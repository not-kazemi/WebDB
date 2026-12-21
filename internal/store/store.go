package store

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"webdb/internal/auth"
	"webdb/internal/formula"
)

const (
	currentSchemaVersion = 1

	activeDBFileName   = "adatbazis.json"
	authConfigFileName = "beallitasok.json"
	backupDirName      = "biztonsagi_mentes"
	dailyBackupDirName = "napi_mentesek"
	trashFileName      = "torolt_adatok_mentes.json"
	changesFileName    = "valtozasok_mentes.json"
	journalFileName    = "torlesi_naplo.jsonl"
	maxDailyBackups    = 30
	maxChangesHistory  = 500

	Party1ID          = "party1"
	Party2ID          = "party2"
	defaultParty1Name = "1. fél"
	defaultParty2Name = "2. fél"
)

var (
	// ErrAlreadyInitialized indicates the initial passcode setup has already been completed.
	ErrAlreadyInitialized = errors.New("a beállítás már korábban elkészült")
	// ErrNotInitialized indicates no passcode exists yet.
	ErrNotInitialized = errors.New("még nincs beállítva jelszó")
	// ErrInvalidPasscode indicates a wrong passcode was supplied.
	ErrInvalidPasscode = errors.New("hibás jelszó")
	// ErrNotFound indicates the requested field or record does not exist.
	ErrNotFound = errors.New("a kért elem nem található")
	// ErrValidation indicates user input failed Hungarian validation rules.
	ErrValidation = errors.New("érvénytelen adat")
	// ErrConflict indicates optimistic concurrency conflict during record update.
	ErrConflict = errors.New("ütközés történt")
)

func validationError(msg string) error {
	return fmt.Errorf("%w: %s", ErrValidation, msg)
}

// ValidationMessage returns a clean Hungarian error message without sentinel prefixes.
func ValidationMessage(err error) string {
	if err == nil {
		return ""
	}
	msg := err.Error()
	prefix := ErrValidation.Error() + ": "
	return strings.TrimPrefix(msg, prefix)
}

// Store persists active data, auth config, daily snapshots, field-level change diffs, and soft-delete backups safely on disk.
type Store struct {
	mu                  sync.RWMutex
	dataDir             string
	dbPath              string
	authPath            string
	backupDir           string
	dailyBackupDir      string
	trashPath           string
	changesPath         string
	journalPath         string
	lastDailyBackupDate string
	maxDailySnapshots   int
	maxDailySnapshotsMB int
	activeOps           atomic.Int64

	db      ActiveDatabase
	auth    AuthConfig
	trash   TrashBackup
	changes ChangesBackup
}

// Open initializes or loads the database, auth settings, daily backups, changes history, and trash backup files from dataDir.
func Open(dataDir string) (*Store, error) {
	absDir, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, err
	}
	backupDir := filepath.Join(absDir, backupDirName)
	dailyDir := filepath.Join(backupDir, dailyBackupDirName)
	if err := os.MkdirAll(absDir, 0o755); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(dailyDir, 0o755); err != nil {
		return nil, err
	}

	s := &Store{
		dataDir:             absDir,
		dbPath:              filepath.Join(absDir, activeDBFileName),
		authPath:            filepath.Join(absDir, authConfigFileName),
		backupDir:           backupDir,
		dailyBackupDir:      dailyDir,
		trashPath:           filepath.Join(backupDir, trashFileName),
		changesPath:         filepath.Join(backupDir, changesFileName),
		journalPath:         filepath.Join(backupDir, journalFileName),
		maxDailySnapshots:   maxDailyBackups,
		maxDailySnapshotsMB: defaultMaxSnapMB,
		db: ActiveDatabase{
			SchemaVersion: currentSchemaVersion,
			Fields:        []Field{},
			Records:       []Record{},
			SavedFilters:  []SavedFilter{},
		},
		auth: AuthConfig{
			Sessions: make(map[string]Session),
		},
		trash: TrashBackup{
			SchemaVersion: currentSchemaVersion,
			Items:         []DeletedRecord{},
		},
		changes: ChangesBackup{
			SchemaVersion: currentSchemaVersion,
			Items:         []ChangeEntry{},
		},
	}

	if err := readJSONIfExists(s.dbPath, &s.db); err != nil {
		return nil, fmt.Errorf("nem sikerült betölteni az adatbázist (%s): %w", s.dbPath, err)
	}
	if s.db.SchemaVersion == 0 {
		s.db.SchemaVersion = currentSchemaVersion
	}
	if s.db.Fields == nil {
		s.db.Fields = []Field{}
	}
	if s.db.Records == nil {
		s.db.Records = []Record{}
	}
	if s.db.SavedFilters == nil {
		s.db.SavedFilters = []SavedFilter{}
	}

	if err := readJSONIfExists(s.authPath, &s.auth); err != nil {
		return nil, fmt.Errorf("nem sikerült betölteni a beállításokat (%s): %w", s.authPath, err)
	}
	if s.auth.Sessions == nil {
		s.auth.Sessions = make(map[string]Session)
	}

	authDirty := false
	// Automatic migration from legacy single-passcode config into PartyAuth slice.
	if len(s.auth.Parties) == 0 && s.auth.PasscodeHash != "" {
		s.auth.Parties = []PartyAuth{
			{
				ID:           Party1ID,
				Name:         defaultParty1Name,
				Role:         RoleEditor,
				PasscodeHash: s.auth.PasscodeHash,
				PasscodeSalt: s.auth.PasscodeSalt,
				Iterations:   s.auth.Iterations,
			},
		}
		s.auth.PasscodeHash = ""
		s.auth.PasscodeSalt = ""
		s.auth.Iterations = 0
		for tokHash, sess := range s.auth.Sessions {
			if sess.PartyID == "" {
				sess.PartyID = Party1ID
				sess.PartyName = defaultParty1Name
				sess.Role = RoleEditor
				s.auth.Sessions[tokHash] = sess
			}
		}
		authDirty = true
	}
	for i := range s.auth.Parties {
		if s.auth.Parties[i].Role == "" {
			if s.auth.Parties[i].ID == PartyReadOnlyID {
				s.auth.Parties[i].Role = RoleReadOnly
			} else {
				s.auth.Parties[i].Role = RoleEditor
			}
		}
	}

	if err := readJSONIfExists(s.trashPath, &s.trash); err != nil {
		return nil, fmt.Errorf("nem sikerült betölteni a biztonsági mentést (%s): %w", s.trashPath, err)
	}
	if s.trash.SchemaVersion == 0 {
		s.trash.SchemaVersion = currentSchemaVersion
	}
	if s.trash.Items == nil {
		s.trash.Items = []DeletedRecord{}
	}

	if err := readJSONIfExists(s.changesPath, &s.changes); err != nil {
		return nil, fmt.Errorf("nem sikerült betölteni a változásnaplót (%s): %w", s.changesPath, err)
	}
	if s.changes.SchemaVersion == 0 {
		s.changes.SchemaVersion = currentSchemaVersion
	}
	if s.changes.Items == nil {
		s.changes.Items = []ChangeEntry{}
	}

	// Ensure formula fields are populated consistently on startup.
	activeFields := s.listActiveFieldsLocked()
	for i := range s.db.Records {
		s.recomputeFormulasLocked(&s.db.Records[i], activeFields)
	}

	now := time.Now()
	if s.pruneSessionsLocked(now.UTC()) {
		authDirty = true
	}
	if authDirty {
		if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
			return nil, err
		}
	}

	// Best-effort daily snapshot on startup if database already contains data.
	s.maybeWriteDailyBackupLocked(now)

	return s, nil
}

// BeginOp increments the in-flight operation counter for graceful soft exit.
func (s *Store) BeginOp() {
	s.activeOps.Add(1)
}

// EndOp decrements the in-flight operation counter.
func (s *Store) EndOp() {
	s.activeOps.Add(-1)
}

// ActiveOps returns the number of currently running read/write operations.
func (s *Store) ActiveOps() int64 {
	n := s.activeOps.Load()
	if n < 0 {
		return 0
	}
	return n
}

// WaitOpsDone blocks until all in-flight operations complete or ctx is canceled.
func (s *Store) WaitOpsDone(ctx context.Context) error {
	ticker := time.NewTicker(25 * time.Millisecond)
	defer ticker.Stop()
	for {
		if s.ActiveOps() == 0 {
			return nil
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-ticker.C:
		}
	}
}

// DataDir returns the absolute path holding active data files.
func (s *Store) DataDir() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.dataDir
}

// BackupDir returns the absolute path holding soft-deleted backup files.
func (s *Store) BackupDir() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.backupDir
}

// DailyBackupDir returns the absolute path holding rolling daily database snapshots.
func (s *Store) DailyBackupDir() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.dailyBackupDir
}

// ChangesPath returns the file path storing field-level edit diffs.
func (s *Store) ChangesPath() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.changesPath
}

func readJSONIfExists(path string, dst any) error {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	if len(strings.TrimSpace(string(data))) == 0 {
		return nil
	}
	return json.Unmarshal(data, dst)
}

func copyFileBestEffort(src, dst string) {
	in, err := os.Open(src)
	if err != nil {
		return
	}
	defer in.Close()

	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return
	}
	_, _ = io.Copy(out, in)
	_ = out.Sync()
	_ = out.Close()
}

func writeJSONAtomic(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}

	var buf strings.Builder
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(v); err != nil {
		return err
	}

	tmpPath := path + ".tmp"
	f, err := os.OpenFile(tmpPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	if _, err := io.WriteString(f, buf.String()); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := f.Sync(); err != nil {
		_ = f.Close()
		_ = os.Remove(tmpPath)
		return err
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return err
	}

	if _, err := os.Stat(path); err == nil {
		copyFileBestEffort(path, path+".elozo")
	}

	// Retry rename briefly to avoid transient antivirus / Windows Defender locks.
	var lastErr error
	for attempt := 0; attempt < 5; attempt++ {
		if err := os.Rename(tmpPath, path); err == nil {
			return nil
		} else {
			lastErr = err
			time.Sleep(time.Duration(attempt+1) * 25 * time.Millisecond)
		}
	}
	_ = os.Remove(tmpPath)
	return lastErr
}

func (s *Store) maybeWriteDailyBackupLocked(now time.Time) {
	if len(s.db.Fields) == 0 && len(s.db.Records) == 0 {
		return
	}
	dateStr := now.Format("2006-01-02")
	if s.lastDailyBackupDate == dateStr {
		return
	}
	snapPath := filepath.Join(s.dailyBackupDir, fmt.Sprintf("adatbazis_%s.json", dateStr))
	if _, err := os.Stat(snapPath); err == nil {
		s.lastDailyBackupDate = dateStr
		return
	}
	snap := DailySnapshot{
		SchemaVersion: currentSchemaVersion,
		BackupDate:    dateStr,
		CreatedAt:     now.UTC().Format(time.RFC3339),
		Fields:        s.db.Fields,
		Records:       s.db.Records,
		TrashCount:    len(s.trash.Items),
	}
	if err := writeJSONAtomic(snapPath, &snap); err != nil {
		return
	}
	s.lastDailyBackupDate = dateStr
	keep := s.maxDailySnapshots
	if keep <= 0 {
		keep = maxDailyBackups
	}
	pruneDailyBackups(s.dailyBackupDir, keep)
}

func pruneDailyBackups(dir string, keep int) {
	if keep <= 0 {
		return
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	var names []string
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, "adatbazis_") && strings.HasSuffix(name, ".json") && !strings.HasSuffix(name, ".elozo") {
			names = append(names, name)
		}
	}
	if len(names) <= keep {
		return
	}
	sort.Strings(names)
	for _, old := range names[:len(names)-keep] {
		_ = os.Remove(filepath.Join(dir, old))
	}
}

func appendJournalLine(path string, item DeletedRecord) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	var buf strings.Builder
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(item); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	if _, err := io.WriteString(f, buf.String()); err != nil {
		return err
	}
	return f.Sync()
}

func newID(prefix string) (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return prefix + "_" + hex.EncodeToString(b), nil
}

func cloneMap(src map[string]any) map[string]any {
	dst := make(map[string]any, len(src))
	for k, v := range src {
		dst[k] = v
	}
	return dst
}

func cloneStringSlice(src []string) []string {
	if src == nil {
		return nil
	}
	out := make([]string, len(src))
	copy(out, src)
	return out
}

func cloneField(f Field) Field {
	if f.Options != nil {
		f.Options = cloneStringSlice(f.Options)
	}
	if f.HighlightRules != nil {
		rules := make([]HighlightRule, len(f.HighlightRules))
		copy(rules, f.HighlightRules)
		f.HighlightRules = rules
	}
	if f.WipLimits != nil {
		lim := make(map[string]int, len(f.WipLimits))
		for k, v := range f.WipLimits {
			lim[k] = v
		}
		f.WipLimits = lim
	}
	return f
}

func cloneRecord(r Record) Record {
	r.Values = cloneMap(r.Values)
	r.IgnoredDuplicates = cloneStringSlice(r.IgnoredDuplicates)
	return r
}

func cloneDeletedRecord(d DeletedRecord) DeletedRecord {
	d.Values = cloneMap(d.Values)
	snap := make(map[string]FieldSnapshot, len(d.FieldSnapshot))
	for k, v := range d.FieldSnapshot {
		snap[k] = v
	}
	d.FieldSnapshot = snap
	return d
}

func effectiveRole(p PartyAuth) string {
	if p.Role == RoleReadOnly || p.ID == PartyReadOnlyID {
		return RoleReadOnly
	}
	return RoleEditor
}

func (s *Store) findPartyLocked(id string) (int, *PartyAuth) {
	for i := range s.auth.Parties {
		if s.auth.Parties[i].ID == id {
			return i, &s.auth.Parties[i]
		}
	}
	return -1, nil
}

func (s *Store) lookupPartyIDByNameLocked(name string) string {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return ""
	}
	for _, p := range s.auth.Parties {
		if strings.EqualFold(p.Name, trimmed) {
			return p.ID
		}
	}
	return ""
}

func (s *Store) listPartiesLocked() []PartyInfo {
	out := make([]PartyInfo, 0, len(s.auth.Parties))
	for _, p := range s.auth.Parties {
		out = append(out, PartyInfo{
			ID:          p.ID,
			Name:        p.Name,
			Role:        effectiveRole(p),
			HasPasscode: p.PasscodeHash != "",
			LastSeenAt:  p.LastSeenAt,
			LastDevice:  p.LastDevice,
			LastIP:      p.LastIP,
		})
	}
	return out
}

// ListParties returns safe party metadata without passcode hashes.
func (s *Store) ListParties() []PartyInfo {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.listPartiesLocked()
}

func (s *Store) pruneSessionsLocked(now time.Time) bool {
	changed := false
	for tokenHash, sess := range s.auth.Sessions {
		if sess.AuthVersion != s.auth.AuthVersion || !now.Before(sess.ExpiresAt) {
			delete(s.auth.Sessions, tokenHash)
			changed = true
		}
	}
	return changed
}

func (s *Store) createSessionLocked(party PartyAuth, clientInfo, deviceCategory, deviceDetail string, now time.Time) (string, error) {
	rawToken, tokenHash, err := auth.NewSessionToken()
	if err != nil {
		return "", err
	}
	sessID, err := newID("sess")
	if err != nil {
		return "", err
	}
	s.pruneSessionsLocked(now)
	role := effectiveRole(party)
	s.auth.Sessions[tokenHash] = Session{
		ID:             sessID,
		AuthVersion:    s.auth.AuthVersion,
		PartyID:        party.ID,
		PartyName:      party.Name,
		Role:           role,
		CreatedAt:      now,
		LastSeenAt:     now,
		ExpiresAt:      now.Add(auth.SessionTTL),
		ClientInfo:     strings.TrimSpace(clientInfo),
		DeviceCategory: strings.TrimSpace(deviceCategory),
		DeviceDetail:   strings.TrimSpace(deviceDetail),
	}
	if _, p := s.findPartyLocked(party.ID); p != nil {
		p.LastSeenAt = now
		p.LastIP = strings.TrimSpace(clientInfo)
		if d := strings.TrimSpace(deviceDetail); d != "" {
			if deviceCategory != "" && !strings.Contains(d, deviceCategory) {
				p.LastDevice = deviceCategory + " (" + d + ")"
			} else {
				p.LastDevice = d
			}
		}
	}
	return rawToken, nil
}

// IsInitialized reports whether at least the primary party passcode has been configured.
func (s *Store) IsInitialized() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.auth.Parties) > 0 && s.auth.Parties[0].PasscodeHash != ""
}

// ActiveSessionCount returns the number of currently valid sessions.
func (s *Store) ActiveSessionCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	now := time.Now()
	count := 0
	for _, sess := range s.auth.Sessions {
		if sess.AuthVersion == s.auth.AuthVersion && now.Before(sess.ExpiresAt) {
			count++
		}
	}
	return count
}

// AppName returns the configured database display name.
func (s *Store) AppName() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.auth.AppName
}

func validateAppName(name string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return "", validationError("a név nem lehet üres")
	}
	if len([]rune(trimmed)) > 80 {
		return "", validationError("a név legfeljebb 80 karakter lehet")
	}
	return trimmed, nil
}

func validatePartyName(name, fallback string) (string, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		trimmed = fallback
	}
	if len([]rune(trimmed)) > 50 {
		return "", validationError("a fél neve legfeljebb 50 karakter lehet")
	}
	return trimmed, nil
}

// SetupPasscode configures the initial database name and 1, 2, or 3 party passcodes (optional read-only viewer) on first launch.
func (s *Store) SetupPasscode(in SetupInput, clientInfo string) (string, PartyInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if len(s.auth.Parties) > 0 && s.auth.Parties[0].PasscodeHash != "" {
		return "", PartyInfo{}, ErrAlreadyInitialized
	}
	trimmedAppName, err := validateAppName(in.AppName)
	if err != nil {
		return "", PartyInfo{}, err
	}

	p1Name, err := validatePartyName(in.Party1Name, defaultParty1Name)
	if err != nil {
		return "", PartyInfo{}, err
	}
	if len([]rune(in.Party1Passcode)) < 4 {
		return "", PartyInfo{}, validationError("az 1. fél jelszavának legalább 4 karakter hosszúnak kell lennie")
	}

	hash1, salt1, iter1, err := auth.HashPasscode(in.Party1Passcode)
	if err != nil {
		return "", PartyInfo{}, err
	}
	parties := []PartyAuth{
		{
			ID:           Party1ID,
			Name:         p1Name,
			Role:         RoleEditor,
			PasscodeHash: hash1,
			PasscodeSalt: salt1,
			Iterations:   iter1,
		},
	}

	useParty2 := in.Party2Enabled || in.Party2Passcode != ""
	if useParty2 {
		p2Name, err := validatePartyName(in.Party2Name, defaultParty2Name)
		if err != nil {
			return "", PartyInfo{}, err
		}
		if strings.EqualFold(p1Name, p2Name) {
			return "", PartyInfo{}, validationError("a két fél neve nem lehet azonos")
		}
		if len([]rune(in.Party2Passcode)) < 4 {
			return "", PartyInfo{}, validationError("a 2. fél jelszavának legalább 4 karakter hosszúnak kell lennie")
		}
		if in.Party2Passcode == in.Party1Passcode {
			return "", PartyInfo{}, validationError("a két fél jelszava nem lehet azonos, hogy a rendszer meg tudja különböztetni őket")
		}
		hash2, salt2, iter2, err := auth.HashPasscode(in.Party2Passcode)
		if err != nil {
			return "", PartyInfo{}, err
		}
		parties = append(parties, PartyAuth{
			ID:           Party2ID,
			Name:         p2Name,
			Role:         RoleEditor,
			PasscodeHash: hash2,
			PasscodeSalt: salt2,
			Iterations:   iter2,
		})
	}

	useParty3 := in.Party3Enabled || in.Party3Passcode != ""
	if useParty3 {
		p3Name, err := validatePartyName(in.Party3Name, defaultParty3Name)
		if err != nil {
			return "", PartyInfo{}, err
		}
		for _, existing := range parties {
			if strings.EqualFold(existing.Name, p3Name) {
				return "", PartyInfo{}, validationError("a megtekintő felhasználó neve nem egyezhet másik fél nevével")
			}
		}
		if len([]rune(in.Party3Passcode)) < 4 {
			return "", PartyInfo{}, validationError("a csak olvasható jelszónak legalább 4 karakter hosszúnak kell lennie")
		}
		if in.Party3Passcode == in.Party1Passcode || (useParty2 && in.Party3Passcode == in.Party2Passcode) {
			return "", PartyInfo{}, validationError("a csak olvasható jelszó nem egyezhet másik fél jelszavával")
		}
		hash3, salt3, iter3, err := auth.HashPasscode(in.Party3Passcode)
		if err != nil {
			return "", PartyInfo{}, err
		}
		parties = append(parties, PartyAuth{
			ID:           PartyReadOnlyID,
			Name:         p3Name,
			Role:         RoleReadOnly,
			PasscodeHash: hash3,
			PasscodeSalt: salt3,
			Iterations:   iter3,
		})
	}

	now := time.Now().UTC()
	nextVersion := s.auth.AuthVersion + 1
	prevAuth := s.auth
	s.auth = AuthConfig{
		AppName:     trimmedAppName,
		Parties:     parties,
		AuthVersion: nextVersion,
		UpdatedAt:   now,
		Sessions:    make(map[string]Session),
	}
	rawToken, err := s.createSessionLocked(parties[0], clientInfo, "", "", now)
	if err != nil {
		s.auth = prevAuth
		return "", PartyInfo{}, err
	}
	if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
		s.auth = prevAuth
		return "", PartyInfo{}, err
	}
	return rawToken, PartyInfo{ID: parties[0].ID, Name: parties[0].Name, Role: RoleEditor, HasPasscode: true}, nil
}

// UpdateAppName updates and persists the database display name.
func (s *Store) UpdateAppName(name string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if len(s.auth.Parties) == 0 || s.auth.Parties[0].PasscodeHash == "" {
		return "", ErrNotInitialized
	}
	trimmed, err := validateAppName(name)
	if err != nil {
		return "", err
	}

	prevName := s.auth.AppName
	prevUpdated := s.auth.UpdatedAt
	s.auth.AppName = trimmed
	s.auth.UpdatedAt = time.Now().UTC()
	if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
		s.auth.AppName = prevName
		s.auth.UpdatedAt = prevUpdated
		return "", err
	}
	return trimmed, nil
}

// UpdateParties updates generic party labels and optionally updates/adds/removes passcodes (including optional read-only viewer).
// Any passcode change increments AuthVersion and invalidates all active sessions.
func (s *Store) UpdateParties(actorPartyID string, in UpdatePartiesInput) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if len(s.auth.Parties) == 0 || s.auth.Parties[0].PasscodeHash == "" {
		return false, ErrNotInitialized
	}

	existingP1 := s.auth.Parties[0]
	existingP1.Role = RoleEditor
	var existingP2 *PartyAuth
	if _, p := s.findPartyLocked(Party2ID); p != nil && p.PasscodeHash != "" {
		copyP2 := *p
		copyP2.Role = RoleEditor
		existingP2 = &copyP2
	}
	var existingP3 *PartyAuth
	if _, p := s.findPartyLocked(PartyReadOnlyID); p != nil && p.PasscodeHash != "" {
		copyP3 := *p
		copyP3.Role = RoleReadOnly
		existingP3 = &copyP3
	}

	p1Name, err := validatePartyName(in.Party1Name, existingP1.Name)
	if err != nil {
		return false, err
	}

	p2NameDefault := defaultParty2Name
	if existingP2 != nil {
		p2NameDefault = existingP2.Name
	}
	p2Name := p2NameDefault
	if in.Party2Enabled {
		p2Name, err = validatePartyName(in.Party2Name, p2NameDefault)
		if err != nil {
			return false, err
		}
		if strings.EqualFold(p1Name, p2Name) {
			return false, validationError("a két fél neve nem lehet azonos")
		}
	}

	p3NameDefault := defaultParty3Name
	if existingP3 != nil {
		p3NameDefault = existingP3.Name
	}
	p3Name := p3NameDefault
	if in.Party3Enabled {
		p3Name, err = validatePartyName(in.Party3Name, p3NameDefault)
		if err != nil {
			return false, err
		}
		if strings.EqualFold(p1Name, p3Name) || (in.Party2Enabled && strings.EqualFold(p2Name, p3Name)) {
			return false, validationError("a megtekintő felhasználó neve nem egyezhet másik fél nevével")
		}
	}

	p1Change := in.Party1NewPasscode != ""
	p2Change := in.Party2Enabled && in.Party2NewPasscode != ""
	p2Add := in.Party2Enabled && existingP2 == nil
	p2Remove := !in.Party2Enabled && existingP2 != nil
	p3Change := in.Party3Enabled && in.Party3NewPasscode != ""
	p3Add := in.Party3Enabled && existingP3 == nil
	p3Remove := !in.Party3Enabled && existingP3 != nil
	passcodesChanged := p1Change || p2Change || p2Add || p2Remove || p3Change || p3Add || p3Remove

	if passcodesChanged {
		_, actor := s.findPartyLocked(actorPartyID)
		if actor == nil {
			actor = &s.auth.Parties[0]
		}
		if !auth.VerifyPasscode(in.CurrentPasscode, actor.PasscodeHash, actor.PasscodeSalt, actor.Iterations) {
			return false, ErrInvalidPasscode
		}
		if p1Change && len([]rune(in.Party1NewPasscode)) < 4 {
			return false, validationError("az 1. fél új jelszavának legalább 4 karakter hosszúnak kell lennie")
		}
		if p2Add && len([]rune(in.Party2NewPasscode)) < 4 {
			return false, validationError("a 2. fél jelszavának legalább 4 karakter hosszúnak kell lennie")
		}
		if p2Change && len([]rune(in.Party2NewPasscode)) < 4 {
			return false, validationError("a 2. fél új jelszavának legalább 4 karakter hosszúnak kell lennie")
		}
		if p3Add && len([]rune(in.Party3NewPasscode)) < 4 {
			return false, validationError("a csak olvasható jelszónak legalább 4 karakter hosszúnak kell lennie")
		}
		if p3Change && len([]rune(in.Party3NewPasscode)) < 4 {
			return false, validationError("a csak olvasható új jelszónak legalább 4 karakter hosszúnak kell lennie")
		}

		// Prevent passcode collisions across all enabled parties.
		checkDistinct := func(newA string, other *PartyAuth, otherNew string, errMsg string) error {
			if newA == "" {
				return nil
			}
			if otherNew != "" {
				if newA == otherNew {
					return validationError(errMsg)
				}
				return nil
			}
			if other != nil && auth.VerifyPasscode(newA, other.PasscodeHash, other.PasscodeSalt, other.Iterations) {
				return validationError(errMsg)
			}
			return nil
		}

		if in.Party2Enabled {
			if err := checkDistinct(in.Party1NewPasscode, existingP2, in.Party2NewPasscode, "a két fél jelszava nem lehet azonos"); err != nil {
				return false, err
			}
			if !p1Change {
				if err := checkDistinct(in.Party2NewPasscode, &existingP1, "", "a két fél jelszava nem lehet azonos"); err != nil {
					return false, err
				}
			}
		}
		if in.Party3Enabled {
			if err := checkDistinct(in.Party1NewPasscode, existingP3, in.Party3NewPasscode, "a csak olvasható jelszó nem egyezhet másik fél jelszavával"); err != nil {
				return false, err
			}
			if !p1Change {
				if err := checkDistinct(in.Party3NewPasscode, &existingP1, "", "a csak olvasható jelszó nem egyezhet másik fél jelszavával"); err != nil {
					return false, err
				}
			}
			if in.Party2Enabled {
				if err := checkDistinct(in.Party2NewPasscode, existingP3, in.Party3NewPasscode, "a csak olvasható jelszó nem egyezhet másik fél jelszavával"); err != nil {
					return false, err
				}
				if !p2Change {
					if err := checkDistinct(in.Party3NewPasscode, existingP2, "", "a csak olvasható jelszó nem egyezhet másik fél jelszavával"); err != nil {
						return false, err
					}
				}
			}
		}
	}

	nextP1 := existingP1
	nextP1.Name = p1Name
	nextP1.Role = RoleEditor
	if p1Change {
		h, salt, iter, err := auth.HashPasscode(in.Party1NewPasscode)
		if err != nil {
			return false, err
		}
		nextP1.PasscodeHash = h
		nextP1.PasscodeSalt = salt
		nextP1.Iterations = iter
	}

	nextParties := []PartyAuth{nextP1}
	if in.Party2Enabled {
		var nextP2 PartyAuth
		if existingP2 != nil {
			nextP2 = *existingP2
		} else {
			nextP2 = PartyAuth{ID: Party2ID, Role: RoleEditor}
		}
		nextP2.Name = p2Name
		nextP2.Role = RoleEditor
		if p2Change {
			h, salt, iter, err := auth.HashPasscode(in.Party2NewPasscode)
			if err != nil {
				return false, err
			}
			nextP2.PasscodeHash = h
			nextP2.PasscodeSalt = salt
			nextP2.Iterations = iter
		}
		nextParties = append(nextParties, nextP2)
	}
	if in.Party3Enabled {
		var nextP3 PartyAuth
		if existingP3 != nil {
			nextP3 = *existingP3
		} else {
			nextP3 = PartyAuth{ID: PartyReadOnlyID, Role: RoleReadOnly}
		}
		nextP3.Name = p3Name
		nextP3.Role = RoleReadOnly
		if p3Change {
			h, salt, iter, err := auth.HashPasscode(in.Party3NewPasscode)
			if err != nil {
				return false, err
			}
			nextP3.PasscodeHash = h
			nextP3.PasscodeSalt = salt
			nextP3.Iterations = iter
		}
		nextParties = append(nextParties, nextP3)
	}

	prevAuth := s.auth
	s.auth.Parties = nextParties
	s.auth.UpdatedAt = time.Now().UTC()
	if passcodesChanged {
		s.auth.AuthVersion++
		s.auth.Sessions = make(map[string]Session)
	} else {
		// Keep sessions valid and update cached party names immediately.
		nameByID := make(map[string]string, len(nextParties))
		for _, p := range nextParties {
			nameByID[p.ID] = p.Name
		}
		for tok, sess := range s.auth.Sessions {
			if updatedName, ok := nameByID[sess.PartyID]; ok {
				sess.PartyName = updatedName
				s.auth.Sessions[tok] = sess
			}
		}
	}

	if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
		s.auth = prevAuth
		return false, err
	}
	return passcodesChanged, nil
}

// ChangePasscode updates the caller party's passcode, increments AuthVersion, and invalidates ALL sessions.
func (s *Store) ChangePasscode(actorPartyID, currentPasscode, newPasscode string) error {
	parties := s.ListParties()
	if len(parties) == 0 {
		return ErrNotInitialized
	}
	in := UpdatePartiesInput{
		CurrentPasscode: currentPasscode,
		Party1Name:      parties[0].Name,
	}
	for _, p := range parties {
		switch p.ID {
		case Party2ID:
			in.Party2Enabled = true
			in.Party2Name = p.Name
		case PartyReadOnlyID:
			in.Party3Enabled = true
			in.Party3Name = p.Name
		}
	}
	if actorPartyID == Party2ID && in.Party2Enabled {
		in.Party2NewPasscode = newPasscode
	} else {
		in.Party1NewPasscode = newPasscode
	}
	_, err := s.UpdateParties(actorPartyID, in)
	return err
}

// ResetPasscodes clears all configured passcodes and sessions while keeping AppName and all database records intact.
func (s *Store) ResetPasscodes() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	prevAuth := s.auth
	s.auth.Parties = nil
	s.auth.PasscodeHash = ""
	s.auth.PasscodeSalt = ""
	s.auth.Iterations = 0
	s.auth.AuthVersion++
	s.auth.Sessions = make(map[string]Session)
	s.auth.UpdatedAt = time.Now().UTC()

	if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
		s.auth = prevAuth
		return err
	}
	return nil
}

// Login validates the passcode against all configured parties and creates a new session token.
func (s *Store) Login(passcode, clientInfo string) (string, PartyInfo, error) {
	return s.LoginWithDevice(passcode, clientInfo, "", "")
}

// LoginWithDevice validates the passcode and attaches detected device metadata to the session and party.
func (s *Store) LoginWithDevice(passcode, clientInfo, deviceCategory, deviceDetail string) (string, PartyInfo, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if len(s.auth.Parties) == 0 || s.auth.Parties[0].PasscodeHash == "" {
		return "", PartyInfo{}, ErrNotInitialized
	}

	var matched *PartyAuth
	for i := range s.auth.Parties {
		p := &s.auth.Parties[i]
		if auth.VerifyPasscode(passcode, p.PasscodeHash, p.PasscodeSalt, p.Iterations) {
			matched = p
			break
		}
	}
	if matched == nil {
		return "", PartyInfo{}, ErrInvalidPasscode
	}

	rawToken, err := s.createSessionLocked(*matched, clientInfo, deviceCategory, deviceDetail, time.Now().UTC())
	if err != nil {
		return "", PartyInfo{}, err
	}
	if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
		return "", PartyInfo{}, err
	}
	return rawToken, PartyInfo{
		ID:          matched.ID,
		Name:        matched.Name,
		Role:        effectiveRole(*matched),
		HasPasscode: true,
		LastSeenAt:  matched.LastSeenAt,
		LastDevice:  matched.LastDevice,
		LastIP:      matched.LastIP,
	}, nil
}

// TouchSessionActivity updates last-seen timestamp and device info (throttled to avoid excessive disk writes).
func (s *Store) TouchSessionActivity(rawToken, ip, deviceCategory, deviceDetail string) {
	if rawToken == "" {
		return
	}
	tokenHash := auth.HashToken(rawToken)
	now := time.Now().UTC()

	s.mu.Lock()
	defer s.mu.Unlock()

	sess, ok := s.auth.Sessions[tokenHash]
	if !ok || sess.AuthVersion != s.auth.AuthVersion {
		return
	}
	deviceStr := strings.TrimSpace(deviceDetail)
	if deviceCategory != "" && deviceStr != "" && !strings.Contains(deviceStr, deviceCategory) {
		deviceStr = deviceCategory + " (" + deviceStr + ")"
	} else if deviceStr == "" {
		deviceStr = deviceCategory
	}

	sameDevice := sess.DeviceCategory == deviceCategory && sess.DeviceDetail == deviceDetail && sess.ClientInfo == ip
	if sameDevice && now.Sub(sess.LastSeenAt) < 30*time.Second {
		return
	}

	sess.LastSeenAt = now
	if ip != "" {
		sess.ClientInfo = ip
	}
	if deviceCategory != "" {
		sess.DeviceCategory = deviceCategory
	}
	if deviceDetail != "" {
		sess.DeviceDetail = deviceDetail
	}
	s.auth.Sessions[tokenHash] = sess

	if _, p := s.findPartyLocked(sess.PartyID); p != nil {
		p.LastSeenAt = now
		if ip != "" {
			p.LastIP = ip
		}
		if deviceStr != "" {
			p.LastDevice = deviceStr
		}
	}
	_ = writeJSONAtomic(s.authPath, &s.auth)
}

// ValidateSession verifies a raw cookie token against active sessions and current AuthVersion.
func (s *Store) ValidateSession(rawToken string) (Session, bool) {
	if rawToken == "" {
		return Session{}, false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	if len(s.auth.Parties) == 0 || s.auth.Parties[0].PasscodeHash == "" {
		return Session{}, false
	}
	tokenHash := auth.HashToken(rawToken)
	sess, ok := s.auth.Sessions[tokenHash]
	if !ok {
		return Session{}, false
	}
	if sess.AuthVersion != s.auth.AuthVersion {
		return Session{}, false
	}
	if !time.Now().UTC().Before(sess.ExpiresAt) {
		return Session{}, false
	}
	if _, p := s.findPartyLocked(sess.PartyID); p != nil {
		sess.PartyName = p.Name
		sess.Role = effectiveRole(*p)
	}
	if sess.Role == "" {
		sess.Role = RoleEditor
	}
	return sess, true
}

// Logout removes the given session token from the store.
func (s *Store) Logout(rawToken string) error {
	if rawToken == "" {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	tokenHash := auth.HashToken(rawToken)
	if _, exists := s.auth.Sessions[tokenHash]; !exists {
		return nil
	}
	delete(s.auth.Sessions, tokenHash)
	return writeJSONAtomic(s.authPath, &s.auth)
}

func (s *Store) listActiveFieldsLocked() []Field {
	out := make([]Field, 0, len(s.db.Fields))
	for _, f := range s.db.Fields {
		if !f.Archived {
			out = append(out, cloneField(f))
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Order != out[j].Order {
			return out[i].Order < out[j].Order
		}
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out
}

// ListActiveFields returns all non-archived dynamic fields ordered by Order.
func (s *Store) ListActiveFields() []Field {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.listActiveFieldsLocked()
}

// ListAllFields returns all fields including archived ones.
func (s *Store) ListAllFields() []Field {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Field, len(s.db.Fields))
	for i, f := range s.db.Fields {
		out[i] = cloneField(f)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Order != out[j].Order {
			return out[i].Order < out[j].Order
		}
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out
}

func cleanOptions(raw []string) []string {
	seen := make(map[string]struct{}, len(raw))
	out := make([]string, 0, len(raw))
	for _, item := range raw {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" {
			continue
		}
		key := strings.ToLower(trimmed)
		if _, dup := seen[key]; dup {
			continue
		}
		seen[key] = struct{}{}
		out = append(out, trimmed)
	}
	return out
}

func cleanAffix(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if len([]rune(trimmed)) > 20 {
		return "", validationError("a jelölő / előtag legfeljebb 20 karakter lehet")
	}
	return trimmed, nil
}

func cleanHighlightRules(raw []HighlightRule) []HighlightRule {
	if len(raw) == 0 {
		return nil
	}
	validCond := map[string]bool{
		"eq": true, "neq": true, "contains": true,
		"lt": true, "lte": true, "gt": true, "gte": true,
		"overdue": true, "due_soon": true, "empty": true, "not_empty": true,
	}
	validColors := map[string]bool{
		"red": true, "amber": true, "green": true, "blue": true, "slate": true,
	}
	out := make([]HighlightRule, 0, len(raw))
	for _, r := range raw {
		cond := strings.ToLower(strings.TrimSpace(r.Condition))
		if !validCond[cond] {
			continue
		}
		color := strings.ToLower(strings.TrimSpace(r.Color))
		if !validColors[color] {
			color = "amber"
		}
		out = append(out, HighlightRule{
			Condition: cond,
			Value:     strings.TrimSpace(r.Value),
			Color:     color,
			Label:     strings.TrimSpace(r.Label),
		})
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

func cleanWipLimits(raw map[string]int) map[string]int {
	if len(raw) == 0 {
		return nil
	}
	out := make(map[string]int)
	for k, v := range raw {
		key := strings.TrimSpace(k)
		if key == "" || v <= 0 {
			continue
		}
		out[key] = v
	}
	if len(out) == 0 {
		return nil
	}
	return out
}

// CreateField adds a new dynamic field to the database schema.
func (s *Store) CreateField(name string, ftype FieldType, required bool, options []string) (Field, error) {
	return s.CreateFieldWithMeta(FieldInput{
		Name:     name,
		Type:     ftype,
		Required: required,
		Options:  options,
	})
}

// CreateFieldWithMeta creates a field with optional prefix/suffix indicators, formula, highlight rules, and WIP limits.
func (s *Store) CreateFieldWithMeta(in FieldInput) (Field, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	trimmedName := strings.TrimSpace(in.Name)
	if trimmedName == "" {
		return Field{}, validationError("a mező neve nem lehet üres")
	}
	if len([]rune(trimmedName)) > 80 {
		return Field{}, validationError("a mező neve legfeljebb 80 karakter lehet")
	}
	if !in.Type.IsValid() {
		return Field{}, validationError("ismeretlen mezőtípus")
	}

	for _, existing := range s.db.Fields {
		if !existing.Archived && strings.EqualFold(existing.Name, trimmedName) {
			return Field{}, validationError("már létezik ilyen nevű mező")
		}
	}

	var cleanedOpts []string
	if in.Type == FieldSelect {
		cleanedOpts = cleanOptions(in.Options)
		if len(cleanedOpts) == 0 {
			return Field{}, validationError("a legördülő listához legalább egy választható értéket meg kell adni")
		}
	}

	prefix, err := cleanAffix(in.Prefix)
	if err != nil {
		return Field{}, err
	}
	suffix, err := cleanAffix(in.Suffix)
	if err != nil {
		return Field{}, err
	}

	formulaExpr := ""
	required := in.Required
	if in.Type == FieldFormula {
		required = false
		formulaExpr = strings.TrimSpace(in.Formula)
		known := s.fieldNamesForFormulaLocked(trimmedName)
		if err := formula.Validate(formulaExpr, known); err != nil {
			return Field{}, validationError("érvénytelen képlet: " + err.Error())
		}
	}

	maxOrder := -1
	for _, f := range s.db.Fields {
		if !f.Archived && f.Order > maxOrder {
			maxOrder = f.Order
		}
	}

	id, err := newID("fld")
	if err != nil {
		return Field{}, err
	}
	now := time.Now().UTC()
	field := Field{
		ID:             id,
		Name:           trimmedName,
		Type:           in.Type,
		Required:       required,
		Options:        cleanedOpts,
		Prefix:         prefix,
		Suffix:         suffix,
		Formula:        formulaExpr,
		HighlightRules: cleanHighlightRules(in.HighlightRules),
		WipLimits:      cleanWipLimits(in.WipLimits),
		Order:          maxOrder + 1,
		CreatedAt:      now,
		UpdatedAt:      now,
	}

	s.db.Fields = append(s.db.Fields, field)
	if field.Type == FieldFormula {
		activeFields := s.listActiveFieldsLocked()
		for i := range s.db.Records {
			s.recomputeFormulasLocked(&s.db.Records[i], activeFields)
		}
	}
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Fields = s.db.Fields[:len(s.db.Fields)-1]
		return Field{}, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return cloneField(field), nil
}

// UpdateField updates field metadata while keeping Field.ID immutable so existing record values survive.
func (s *Store) UpdateField(id, name string, ftype FieldType, required bool, options []string) (Field, error) {
	return s.UpdateFieldWithMeta(id, FieldInput{
		Name:     name,
		Type:     ftype,
		Required: required,
		Options:  options,
	})
}

// UpdateFieldWithMeta updates field metadata including indicators, formula, highlights, and WIP limits.
func (s *Store) UpdateFieldWithMeta(id string, in FieldInput) (Field, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, f := range s.db.Fields {
		if f.ID == id && !f.Archived {
			idx = i
			break
		}
	}
	if idx == -1 {
		return Field{}, ErrNotFound
	}

	trimmedName := strings.TrimSpace(in.Name)
	if trimmedName == "" {
		return Field{}, validationError("a mező neve nem lehet üres")
	}
	if len([]rune(trimmedName)) > 80 {
		return Field{}, validationError("a mező neve legfeljebb 80 karakter lehet")
	}
	if !in.Type.IsValid() {
		return Field{}, validationError("ismeretlen mezőtípus")
	}

	for i, existing := range s.db.Fields {
		if i != idx && !existing.Archived && strings.EqualFold(existing.Name, trimmedName) {
			return Field{}, validationError("már létezik ilyen nevű mező")
		}
	}

	var cleanedOpts []string
	if in.Type == FieldSelect {
		cleanedOpts = cleanOptions(in.Options)
		if len(cleanedOpts) == 0 {
			return Field{}, validationError("a legördülő listához legalább egy választható értéket meg kell adni")
		}
	}

	prefix, err := cleanAffix(in.Prefix)
	if err != nil {
		return Field{}, err
	}
	suffix, err := cleanAffix(in.Suffix)
	if err != nil {
		return Field{}, err
	}

	formulaExpr := ""
	required := in.Required
	if in.Type == FieldFormula {
		required = false
		formulaExpr = strings.TrimSpace(in.Formula)
		known := s.fieldNamesForFormulaLocked(id)
		if err := formula.Validate(formulaExpr, known); err != nil {
			return Field{}, validationError("érvénytelen képlet: " + err.Error())
		}
	}

	prev := cloneField(s.db.Fields[idx])
	updated := prev
	updated.Name = trimmedName
	updated.Type = in.Type
	updated.Required = required
	updated.Options = cleanedOpts
	updated.Prefix = prefix
	updated.Suffix = suffix
	updated.Formula = formulaExpr
	if in.HighlightRules != nil {
		updated.HighlightRules = cleanHighlightRules(in.HighlightRules)
	}
	if in.WipLimits != nil {
		updated.WipLimits = cleanWipLimits(in.WipLimits)
	}
	updated.UpdatedAt = time.Now().UTC()

	s.db.Fields[idx] = updated
	activeFields := s.listActiveFieldsLocked()
	for i := range s.db.Records {
		s.recomputeFormulasLocked(&s.db.Records[i], activeFields)
	}
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Fields[idx] = prev
		return Field{}, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return cloneField(updated), nil
}

// UpdateFieldWipLimits updates per-column WIP warning limits for a select field.
func (s *Store) UpdateFieldWipLimits(id string, limits map[string]int) (Field, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, f := range s.db.Fields {
		if f.ID == id && !f.Archived {
			idx = i
			break
		}
	}
	if idx == -1 {
		return Field{}, ErrNotFound
	}
	if s.db.Fields[idx].Type != FieldSelect {
		return Field{}, validationError("WIP-limit csak legördülő lista mezőhöz állítható be")
	}

	prev := cloneField(s.db.Fields[idx])
	s.db.Fields[idx].WipLimits = cleanWipLimits(limits)
	s.db.Fields[idx].UpdatedAt = time.Now().UTC()
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Fields[idx] = prev
		return Field{}, err
	}
	return cloneField(s.db.Fields[idx]), nil
}

// ReorderFields assigns sequential Order indices according to orderedIDs.
func (s *Store) ReorderFields(orderedIDs []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	orderMap := make(map[string]int, len(orderedIDs))
	nextOrder := 0
	for _, id := range orderedIDs {
		if _, exists := orderMap[id]; exists {
			continue
		}
		orderMap[id] = nextOrder
		nextOrder++
	}

	prevFields := make([]Field, len(s.db.Fields))
	copy(prevFields, s.db.Fields)

	remaining := make([]int, 0)
	for i, f := range s.db.Fields {
		if f.Archived {
			continue
		}
		if ord, ok := orderMap[f.ID]; ok {
			s.db.Fields[i].Order = ord
		} else {
			remaining = append(remaining, i)
		}
	}
	sort.SliceStable(remaining, func(i, j int) bool {
		return prevFields[remaining[i]].Order < prevFields[remaining[j]].Order
	})
	for _, idx := range remaining {
		s.db.Fields[idx].Order = nextOrder
		nextOrder++
	}

	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Fields = prevFields
		return err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return nil
}

// ArchiveField hides a field from active editing while retaining metadata for historical records.
func (s *Store) ArchiveField(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, f := range s.db.Fields {
		if f.ID == id && !f.Archived {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ErrNotFound
	}

	prev := s.db.Fields[idx]
	s.db.Fields[idx].Archived = true
	s.db.Fields[idx].UpdatedAt = time.Now().UTC()

	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Fields[idx] = prev
		return err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return nil
}

// ListRecords returns copies of all active records.
func (s *Store) ListRecords() []Record {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]Record, len(s.db.Records))
	for i, r := range s.db.Records {
		out[i] = cloneRecord(r)
	}
	return out
}

// GetRecord returns a copy of a single active record by ID.
func (s *Store) GetRecord(id string) (Record, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, r := range s.db.Records {
		if r.ID == id {
			return cloneRecord(r), true
		}
	}
	return Record{}, false
}

// ListTrash returns copies of all soft-removed records in the separate backup store.
func (s *Store) ListTrash() []DeletedRecord {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]DeletedRecord, len(s.trash.Items))
	for i, item := range s.trash.Items {
		out[i] = cloneDeletedRecord(item)
	}
	return out
}

// TrashCount returns the number of soft-removed backup records.
func (s *Store) TrashCount() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.trash.Items)
}

func normalizeValueForField(f Field, raw any) (any, error) {
	if f.Type == FieldFormula {
		return nil, nil
	}
	switch f.Type {
	case FieldBoolean:
		if raw == nil {
			return false, nil
		}
		switch v := raw.(type) {
		case bool:
			return v, nil
		case string:
			s := strings.ToLower(strings.TrimSpace(v))
			if s == "true" || s == "1" || s == "igen" {
				return true, nil
			}
			return false, nil
		default:
			return false, validationError(fmt.Sprintf("a(z) „%s” mező értéke érvénytelen", f.Name))
		}

	case FieldNumber:
		if raw == nil {
			if f.Required {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mező kitöltése kötelező", f.Name))
			}
			return nil, nil
		}
		switch v := raw.(type) {
		case float64:
			if math.IsNaN(v) || math.IsInf(v, 0) {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mezőbe érvényes számot adjon meg", f.Name))
			}
			return v, nil
		case int:
			return float64(v), nil
		case int64:
			return float64(v), nil
		case json.Number:
			n, err := v.Float64()
			if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mezőbe érvényes számot adjon meg", f.Name))
			}
			return n, nil
		case string:
			trimmed := strings.TrimSpace(v)
			if trimmed == "" {
				if f.Required {
					return nil, validationError(fmt.Sprintf("a(z) „%s” mező kitöltése kötelező", f.Name))
				}
				return nil, nil
			}
			if strings.HasPrefix(trimmed, "=") {
				// Preserve inline formula expression for evalInlineNumberExpressionsLocked.
				return trimmed, nil
			}
			normalized := strings.ReplaceAll(strings.ReplaceAll(trimmed, " ", ""), ",", ".")
			n, err := strconv.ParseFloat(normalized, 64)
			if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mezőbe érvényes számot adjon meg", f.Name))
			}
			return n, nil
		default:
			return nil, validationError(fmt.Sprintf("a(z) „%s” mezőbe érvényes számot adjon meg", f.Name))
		}

	case FieldDate:
		if raw == nil {
			if f.Required {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mező kitöltése kötelező", f.Name))
			}
			return "", nil
		}
		str, ok := raw.(string)
		if !ok {
			return nil, validationError(fmt.Sprintf("a(z) „%s” mező dátumformátuma érvénytelen", f.Name))
		}
		trimmed := strings.TrimSpace(str)
		if trimmed == "" {
			if f.Required {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mező kitöltése kötelező", f.Name))
			}
			return "", nil
		}
		if _, err := time.Parse("2006-01-02", trimmed); err != nil {
			return nil, validationError(fmt.Sprintf("a(z) „%s” mezőben érvényes dátumot adjon meg (ÉÉÉÉ-HH-NN)", f.Name))
		}
		return trimmed, nil

	case FieldSelect:
		if raw == nil {
			if f.Required {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mezőből válasszon egy értéket", f.Name))
			}
			return "", nil
		}
		str, ok := raw.(string)
		if !ok {
			return nil, validationError(fmt.Sprintf("a(z) „%s” mező értéke érvénytelen", f.Name))
		}
		trimmed := strings.TrimSpace(str)
		if trimmed == "" {
			if f.Required {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mezőből válasszon egy értéket", f.Name))
			}
			return "", nil
		}
		return trimmed, nil

	default: // FieldText, FieldTextarea
		if raw == nil {
			if f.Required {
				return nil, validationError(fmt.Sprintf("a(z) „%s” mező kitöltése kötelező", f.Name))
			}
			return "", nil
		}
		str, ok := raw.(string)
		if !ok {
			str = fmt.Sprint(raw)
		}
		trimmed := strings.TrimSpace(str)
		if trimmed == "" && f.Required {
			return nil, validationError(fmt.Sprintf("a(z) „%s” mező kitöltése kötelező", f.Name))
		}
		return trimmed, nil
	}
}

func (s *Store) fieldNamesForFormulaLocked(excludeIDOrName string) []string {
	var names []string
	for _, f := range s.db.Fields {
		if f.Archived {
			continue
		}
		if f.ID == excludeIDOrName || strings.EqualFold(f.Name, excludeIDOrName) {
			continue
		}
		if f.Type == FieldNumber || f.Type == FieldFormula || f.Type == FieldBoolean {
			names = append(names, f.Name)
		}
	}
	return names
}

func toFloat64(val any) (float64, bool) {
	switch v := val.(type) {
	case float64:
		if math.IsNaN(v) || math.IsInf(v, 0) {
			return 0, false
		}
		return v, true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case json.Number:
		n, err := v.Float64()
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return 0, false
		}
		return n, true
	case bool:
		if v {
			return 1, true
		}
		return 0, true
	case string:
		trimmed := strings.TrimSpace(v)
		if trimmed == "" || strings.HasPrefix(trimmed, "=") {
			return 0, false
		}
		normalized := strings.ReplaceAll(strings.ReplaceAll(trimmed, " ", ""), ",", ".")
		n, err := strconv.ParseFloat(normalized, 64)
		if err != nil || math.IsNaN(n) || math.IsInf(n, 0) {
			return 0, false
		}
		return n, true
	default:
		return 0, false
	}
}

func buildNumericVarMap(fields []Field, values map[string]any) map[string]float64 {
	vars := make(map[string]float64, len(fields))
	for _, f := range fields {
		norm := formula.NormalizeIdentifier(f.Name)
		if norm == "" {
			continue
		}
		if fl, ok := toFloat64(values[f.ID]); ok {
			vars[norm] = fl
		}
	}
	return vars
}

func (s *Store) evalInlineNumberExpressionsLocked(fields []Field, values map[string]any) error {
	vars := buildNumericVarMap(fields, values)
	for _, f := range fields {
		if f.Type != FieldNumber {
			continue
		}
		str, ok := values[f.ID].(string)
		if !ok || !strings.HasPrefix(strings.TrimSpace(str), "=") {
			continue
		}
		val, _, err := formula.EvaluateExpressionString(str, vars)
		if err != nil {
			return validationError(fmt.Sprintf("a(z) „%s” mező képlethibája: %s", f.Name, err.Error()))
		}
		values[f.ID] = val
		vars[formula.NormalizeIdentifier(f.Name)] = val
	}
	return nil
}

func (s *Store) recomputeFormulasLocked(rec *Record, fields []Field) {
	if rec == nil {
		return
	}
	if rec.Values == nil {
		rec.Values = make(map[string]any)
	}
	var formulaFields []Field
	for _, f := range fields {
		if f.Type == FieldFormula && strings.TrimSpace(f.Formula) != "" {
			formulaFields = append(formulaFields, f)
		}
	}
	if len(formulaFields) == 0 {
		return
	}

	// Build dependency names for cycle avoidance.
	formulaNames := make(map[string]Field, len(formulaFields))
	for _, f := range formulaFields {
		formulaNames[formula.NormalizeIdentifier(f.Name)] = f
	}
	vars := buildNumericVarMap(fields, rec.Values)
	resolved := make(map[string]bool, len(formulaFields))

	// Iterative resolution handles chained formulas while ignoring circular dependencies cleanly.
	for pass := 0; pass < len(formulaFields); pass++ {
		progressed := false
		for _, f := range formulaFields {
			if resolved[f.ID] {
				continue
			}
			refs, err := formula.ExtractReferences(f.Formula)
			if err != nil {
				rec.Values[f.ID] = nil
				resolved[f.ID] = true
				continue
			}
			wait := false
			for _, ref := range refs {
				if depField, isFormulaDep := formulaNames[ref]; isFormulaDep && !resolved[depField.ID] {
					wait = true
					break
				}
			}
			if wait {
				continue
			}
			val, err := formula.Evaluate(f.Formula, vars)
			if err != nil {
				rec.Values[f.ID] = nil
			} else {
				rounded := math.Round(val*1e6) / 1e6
				rec.Values[f.ID] = rounded
				vars[formula.NormalizeIdentifier(f.Name)] = rounded
			}
			resolved[f.ID] = true
			progressed = true
		}
		if !progressed {
			break
		}
	}
	for _, f := range formulaFields {
		if !resolved[f.ID] {
			rec.Values[f.ID] = nil
		}
	}
}

func (s *Store) maxBoardOrderLocked() float64 {
	var maxOrd float64
	for _, r := range s.db.Records {
		if r.BoardOrder > maxOrd {
			maxOrd = r.BoardOrder
		}
	}
	return maxOrd
}

func valuesEqualForDiff(f Field, a, b any) bool {
	if f.Type == FieldBoolean {
		ab, _ := a.(bool)
		bb, _ := b.(bool)
		return ab == bb
	}
	aEmpty := a == nil || strings.TrimSpace(fmt.Sprint(a)) == ""
	bEmpty := b == nil || strings.TrimSpace(fmt.Sprint(b)) == ""
	if aEmpty && bEmpty {
		return true
	}
	if aEmpty != bEmpty {
		return false
	}
	if f.Type == FieldNumber {
		af, aok := toFloat64(a)
		bf, bok := toFloat64(b)
		if aok && bok {
			return math.Abs(af-bf) < 1e-9
		}
	}
	return fmt.Sprint(a) == fmt.Sprint(b)
}

func computeFieldDiffs(fields []Field, oldVals, newVals map[string]any) []FieldDiff {
	var diffs []FieldDiff
	for _, f := range fields {
		if f.Type == FieldFormula {
			continue
		}
		ov := oldVals[f.ID]
		nv := newVals[f.ID]
		if !valuesEqualForDiff(f, ov, nv) {
			diffs = append(diffs, FieldDiff{
				FieldID:   f.ID,
				FieldName: f.Name,
				OldValue:  ov,
				NewValue:  nv,
			})
		}
	}
	return diffs
}

func summarizeRecordLabel(fields []Field, vals map[string]any) string {
	for _, f := range fields {
		if f.Type == FieldText {
			if s := strings.TrimSpace(fmt.Sprint(vals[f.ID])); s != "" && vals[f.ID] != nil {
				return s
			}
		}
	}
	for _, f := range fields {
		if f.Type == FieldBoolean || f.Type == FieldFormula {
			continue
		}
		if vals[f.ID] != nil {
			if s := strings.TrimSpace(fmt.Sprint(vals[f.ID])); s != "" {
				return s
			}
		}
	}
	return "Névtelen elem"
}

// CreateRecord validates and inserts a new record into the active database with actor attribution.
func (s *Store) CreateRecord(values map[string]any, actor string) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	activeFields := s.listActiveFieldsLocked()
	if len(activeFields) == 0 {
		return Record{}, validationError("először hozzon létre legalább egy mezőt a „Mezők kezelése” ablakban")
	}

	normalized := make(map[string]any, len(activeFields))
	for _, f := range activeFields {
		if f.Type == FieldFormula {
			continue
		}
		var raw any
		if values != nil {
			raw = values[f.ID]
		}
		val, err := normalizeValueForField(f, raw)
		if err != nil {
			return Record{}, err
		}
		normalized[f.ID] = val
	}
	if err := s.evalInlineNumberExpressionsLocked(activeFields, normalized); err != nil {
		return Record{}, err
	}

	id, err := newID("rec")
	if err != nil {
		return Record{}, err
	}
	now := time.Now().UTC()
	actorName := strings.TrimSpace(actor)
	actorID := s.lookupPartyIDByNameLocked(actorName)
	rec := Record{
		ID:          id,
		Values:      normalized,
		BoardOrder:  s.maxBoardOrderLocked() + 1000,
		CreatedAt:   now,
		UpdatedAt:   now,
		CreatedBy:   actorName,
		CreatedByID: actorID,
		UpdatedBy:   actorName,
		UpdatedByID: actorID,
	}
	s.recomputeFormulasLocked(&rec, activeFields)

	s.db.Records = append(s.db.Records, rec)
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records = s.db.Records[:len(s.db.Records)-1]
		return Record{}, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return cloneRecord(rec), nil
}

// UpdateRecord updates active field values on an existing record with optimistic concurrency checking
// and writes ONLY changed fields into the lightweight change history backup.
func (s *Store) UpdateRecord(id string, values map[string]any, actor string, expectedUpdatedAt *time.Time) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, r := range s.db.Records {
		if r.ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return Record{}, ErrNotFound
	}

	prev := cloneRecord(s.db.Records[idx])
	if expectedUpdatedAt != nil && !expectedUpdatedAt.IsZero() && !prev.UpdatedAt.Equal(*expectedUpdatedAt) {
		return Record{}, ErrConflict
	}

	activeFields := s.listActiveFieldsLocked()
	merged := cloneMap(prev.Values)
	for _, f := range activeFields {
		if f.Type == FieldFormula {
			continue
		}
		var raw any
		if values != nil {
			raw = values[f.ID]
		}
		val, err := normalizeValueForField(f, raw)
		if err != nil {
			return Record{}, err
		}
		merged[f.ID] = val
	}
	if err := s.evalInlineNumberExpressionsLocked(activeFields, merged); err != nil {
		return Record{}, err
	}

	actorName := strings.TrimSpace(actor)
	if actorName == "" {
		actorName = prev.UpdatedBy
	}
	actorID := s.lookupPartyIDByNameLocked(actorName)
	if actorID == "" {
		actorID = prev.UpdatedByID
	}
	now := time.Now().UTC()
	updated := Record{
		ID:                prev.ID,
		Values:            merged,
		BoardOrder:        prev.BoardOrder,
		IgnoredDuplicates: cloneStringSlice(prev.IgnoredDuplicates),
		CreatedAt:         prev.CreatedAt,
		UpdatedAt:         now,
		CreatedBy:         prev.CreatedBy,
		CreatedByID:       prev.CreatedByID,
		UpdatedBy:         actorName,
		UpdatedByID:       actorID,
	}
	s.recomputeFormulasLocked(&updated, activeFields)

	diffs := computeFieldDiffs(activeFields, prev.Values, updated.Values)
	prevChanges := make([]ChangeEntry, len(s.changes.Items))
	copy(prevChanges, s.changes.Items)
	if len(diffs) > 0 {
		if cid, err := newID("chg"); err == nil {
			entry := ChangeEntry{
				ID:          cid,
				RecordID:    updated.ID,
				RecordLabel: summarizeRecordLabel(activeFields, updated.Values),
				ChangedAt:   now,
				ChangedBy:   actorName,
				Changes:     diffs,
			}
			s.changes.Items = append([]ChangeEntry{entry}, s.changes.Items...)
			if len(s.changes.Items) > maxChangesHistory {
				s.changes.Items = s.changes.Items[:maxChangesHistory]
			}
			if err := writeJSONAtomic(s.changesPath, &s.changes); err != nil {
				s.changes.Items = prevChanges
				return Record{}, err
			}
		}
	}

	s.db.Records[idx] = updated
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records[idx] = prev
		s.changes.Items = prevChanges
		return Record{}, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return cloneRecord(updated), nil
}

// UpdateRecordIgnoredDuplicates persists duplicate pair IDs that the user chose to ignore.
func (s *Store) UpdateRecordIgnoredDuplicates(id string, ignored []string) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, r := range s.db.Records {
		if r.ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return Record{}, ErrNotFound
	}
	prev := cloneRecord(s.db.Records[idx])
	s.db.Records[idx].IgnoredDuplicates = cleanOptions(ignored)
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records[idx] = prev
		return Record{}, err
	}
	return cloneRecord(s.db.Records[idx]), nil
}

// ListChanges returns field-level edit history entries newest-first.
func (s *Store) ListChanges() []ChangeEntry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]ChangeEntry, len(s.changes.Items))
	for i, item := range s.changes.Items {
		c := item
		diffs := make([]FieldDiff, len(item.Changes))
		copy(diffs, item.Changes)
		c.Changes = diffs
		out[i] = c
	}
	return out
}

// RevertChange reverts ONLY the fields recorded in changeID back to their OldValue.
func (s *Store) RevertChange(changeID, actor string) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	var target *ChangeEntry
	for i := range s.changes.Items {
		if s.changes.Items[i].ID == changeID {
			target = &s.changes.Items[i]
			break
		}
	}
	if target == nil {
		return Record{}, ErrNotFound
	}

	recIdx := -1
	for i, r := range s.db.Records {
		if r.ID == target.RecordID {
			recIdx = i
			break
		}
	}
	if recIdx == -1 {
		return Record{}, ErrNotFound
	}

	prev := cloneRecord(s.db.Records[recIdx])
	nextVals := cloneMap(prev.Values)
	for _, d := range target.Changes {
		nextVals[d.FieldID] = d.OldValue
	}
	activeFields := s.listActiveFieldsLocked()
	now := time.Now().UTC()
	actorName := strings.TrimSpace(actor)
	updated := Record{
		ID:                prev.ID,
		Values:            nextVals,
		BoardOrder:        prev.BoardOrder,
		IgnoredDuplicates: cloneStringSlice(prev.IgnoredDuplicates),
		CreatedAt:         prev.CreatedAt,
		UpdatedAt:         now,
		CreatedBy:         prev.CreatedBy,
		CreatedByID:       prev.CreatedByID,
		UpdatedBy:         actorName,
		UpdatedByID:       s.lookupPartyIDByNameLocked(actorName),
	}
	s.recomputeFormulasLocked(&updated, activeFields)
	s.db.Records[recIdx] = updated

	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records[recIdx] = prev
		return Record{}, err
	}
	return cloneRecord(updated), nil
}

// EmptyTrash permanently clears deleted trash items and field-level edit diffs after multi-step confirmation.
// A safety snapshot is NOT skipped — callers get the exact cleared counts.
func (s *Store) EmptyTrash() (deletedCleared int, changesCleared int, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	deletedCleared = len(s.trash.Items)
	changesCleared = len(s.changes.Items)
	prevTrash := s.trash
	prevChanges := s.changes

	s.trash.Items = []DeletedRecord{}
	s.changes.Items = []ChangeEntry{}
	if err := writeJSONAtomic(s.trashPath, &s.trash); err != nil {
		s.trash = prevTrash
		s.changes = prevChanges
		return 0, 0, err
	}
	if err := writeJSONAtomic(s.changesPath, &s.changes); err != nil {
		s.changes = prevChanges
		return deletedCleared, 0, err
	}
	return deletedCleared, changesCleared, nil
}

// ListSavedFilters returns all persisted search filter presets.
func (s *Store) ListSavedFilters() []SavedFilter {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]SavedFilter, len(s.db.SavedFilters))
	copy(out, s.db.SavedFilters)
	return out
}

// SaveFilter creates and persists a named search filter preset.
func (s *Store) SaveFilter(name, query, creatorFilter, actor string) (SavedFilter, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		return SavedFilter{}, validationError("a szűrő neve nem lehet üres")
	}
	if len([]rune(trimmedName)) > 60 {
		return SavedFilter{}, validationError("a szűrő neve legfeljebb 60 karakter lehet")
	}
	trimmedQuery := strings.TrimSpace(query)
	cf := strings.TrimSpace(creatorFilter)
	if cf != "mine" && cf != "others" {
		cf = "all"
	}
	if trimmedQuery == "" && cf == "all" {
		return SavedFilter{}, validationError("adjon meg keresési feltételt vagy létrehozó szűrőt")
	}

	id, err := newID("flt")
	if err != nil {
		return SavedFilter{}, err
	}
	sf := SavedFilter{
		ID:            id,
		Name:          trimmedName,
		Query:         trimmedQuery,
		CreatorFilter: cf,
		CreatedAt:     time.Now().UTC(),
		CreatedBy:     strings.TrimSpace(actor),
	}
	prev := append([]SavedFilter(nil), s.db.SavedFilters...)
	s.db.SavedFilters = append(s.db.SavedFilters, sf)
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.SavedFilters = prev
		return SavedFilter{}, err
	}
	return sf, nil
}

// DeleteSavedFilter removes a saved search filter preset by ID.
func (s *Store) DeleteSavedFilter(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, sf := range s.db.SavedFilters {
		if sf.ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return ErrNotFound
	}
	prev := append([]SavedFilter(nil), s.db.SavedFilters...)
	s.db.SavedFilters = append(s.db.SavedFilters[:idx], s.db.SavedFilters[idx+1:]...)
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.SavedFilters = prev
		return err
	}
	return nil
}

// SetDataDir validates newDir is writable, optionally copies existing data files, and switches store paths.
func (s *Store) SetDataDir(newDir string, copyExisting bool) error {
	absNew, err := filepath.Abs(strings.TrimSpace(newDir))
	if err != nil {
		return validationError("érvénytelen mappaútvonal")
	}
	if err := os.MkdirAll(absNew, 0o755); err != nil {
		return validationError(fmt.Sprintf("nem sikerült létrehozni a mappát: %v", err))
	}
	probe, err := os.CreateTemp(absNew, ".webdb_write_test_*")
	if err != nil {
		return validationError(fmt.Sprintf("a megadott mappa nem írható: %v", err))
	}
	probeName := probe.Name()
	_ = probe.Close()
	_ = os.Remove(probeName)

	s.mu.Lock()
	defer s.mu.Unlock()

	if copyExisting && !strings.EqualFold(absNew, s.dataDir) {
		_ = os.MkdirAll(filepath.Join(absNew, backupDirName, dailyBackupDirName), 0o755)
		copyFileBestEffort(s.dbPath, filepath.Join(absNew, activeDBFileName))
		copyFileBestEffort(s.authPath, filepath.Join(absNew, authConfigFileName))
		copyFileBestEffort(s.trashPath, filepath.Join(absNew, backupDirName, trashFileName))
		copyFileBestEffort(s.changesPath, filepath.Join(absNew, backupDirName, changesFileName))
		copyFileBestEffort(s.journalPath, filepath.Join(absNew, backupDirName, journalFileName))
	}

	s.dataDir = absNew
	s.dbPath = filepath.Join(absNew, activeDBFileName)
	s.authPath = filepath.Join(absNew, authConfigFileName)
	s.backupDir = filepath.Join(absNew, backupDirName)
	s.dailyBackupDir = filepath.Join(s.backupDir, dailyBackupDirName)
	s.trashPath = filepath.Join(s.backupDir, trashFileName)
	s.changesPath = filepath.Join(s.backupDir, changesFileName)
	s.journalPath = filepath.Join(s.backupDir, journalFileName)
	_ = os.MkdirAll(s.dailyBackupDir, 0o755)

	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		return err
	}
	if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
		return err
	}
	return nil
}

// SoftDeleteRecord removes a record from active storage and writes a snapshot into the separate backup store and journal.
func (s *Store) SoftDeleteRecord(id, actor string) (DeletedRecord, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, r := range s.db.Records {
		if r.ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return DeletedRecord{}, ErrNotFound
	}

	rec := s.db.Records[idx]
	fieldByID := make(map[string]Field, len(s.db.Fields))
	snapshot := make(map[string]FieldSnapshot)
	for _, f := range s.db.Fields {
		fieldByID[f.ID] = f
		if !f.Archived {
			snapshot[f.ID] = FieldSnapshot{Name: f.Name, Type: f.Type}
		}
	}
	for k := range rec.Values {
		if f, ok := fieldByID[k]; ok {
			snapshot[k] = FieldSnapshot{Name: f.Name, Type: f.Type}
		} else if _, exists := snapshot[k]; !exists {
			snapshot[k] = FieldSnapshot{Name: k, Type: FieldText}
		}
	}

	deleted := DeletedRecord{
		ID:            rec.ID,
		Values:        cloneMap(rec.Values),
		FieldSnapshot: snapshot,
		CreatedAt:     rec.CreatedAt,
		UpdatedAt:     rec.UpdatedAt,
		DeletedAt:     time.Now().UTC(),
		CreatedBy:     rec.CreatedBy,
		UpdatedBy:     rec.UpdatedBy,
		DeletedBy:     strings.TrimSpace(actor),
	}

	prevTrash := make([]DeletedRecord, len(s.trash.Items))
	copy(prevTrash, s.trash.Items)

	// Persist backup FIRST so worst-case data loss cannot happen even on power cut.
	s.trash.Items = append([]DeletedRecord{deleted}, s.trash.Items...)
	if err := writeJSONAtomic(s.trashPath, &s.trash); err != nil {
		s.trash.Items = prevTrash
		return DeletedRecord{}, fmt.Errorf("nem sikerült biztonsági mentést készíteni: %w", err)
	}
	if err := appendJournalLine(s.journalPath, deleted); err != nil {
		s.trash.Items = prevTrash
		_ = writeJSONAtomic(s.trashPath, &s.trash)
		return DeletedRecord{}, fmt.Errorf("nem sikerült a törlési naplóba írni: %w", err)
	}

	prevRecords := make([]Record, len(s.db.Records))
	copy(prevRecords, s.db.Records)
	s.db.Records = append(s.db.Records[:idx], s.db.Records[idx+1:]...)
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records = prevRecords
		return DeletedRecord{}, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())

	return cloneDeletedRecord(deleted), nil
}

// RestoreRecord moves a soft-removed record from backup back into the active database.
// The append-only journal remains untouched as permanent worst-case history.
func (s *Store) RestoreRecord(id, actor string) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, item := range s.trash.Items {
		if item.ID == id {
			idx = i
			break
		}
	}
	if idx == -1 {
		return Record{}, ErrNotFound
	}

	item := s.trash.Items[idx]
	actorName := strings.TrimSpace(actor)
	if actorName == "" {
		actorName = item.UpdatedBy
	}
	restored := Record{
		ID:        item.ID,
		Values:    cloneMap(item.Values),
		CreatedAt: item.CreatedAt,
		UpdatedAt: time.Now().UTC(),
		CreatedBy: item.CreatedBy,
		UpdatedBy: actorName,
	}

	prevRecords := make([]Record, len(s.db.Records))
	copy(prevRecords, s.db.Records)
	prevTrash := make([]DeletedRecord, len(s.trash.Items))
	copy(prevTrash, s.trash.Items)

	s.db.Records = append(s.db.Records, restored)
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records = prevRecords
		return Record{}, err
	}

	s.trash.Items = append(s.trash.Items[:idx], s.trash.Items[idx+1:]...)
	if err := writeJSONAtomic(s.trashPath, &s.trash); err != nil {
		s.trash.Items = prevTrash
		return Record{}, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())

	return cloneRecord(restored), nil
}

// UpdateFieldOptions updates options for a select field and atomically migrates matching active records.
func (s *Store) UpdateFieldOptions(id string, options []string, renameMap map[string]string, clearRemoved bool) (Field, int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := -1
	for i, f := range s.db.Fields {
		if f.ID == id && !f.Archived {
			idx = i
			break
		}
	}
	if idx == -1 {
		return Field{}, 0, ErrNotFound
	}
	if s.db.Fields[idx].Type != FieldSelect {
		return Field{}, 0, validationError("ez a művelet csak legördülő lista mezőnél használható")
	}

	cleanedOpts := cleanOptions(options)
	if len(cleanedOpts) == 0 {
		return Field{}, 0, validationError("legalább egy oszlopnak (opciónak) maradnia kell")
	}

	allowed := make(map[string]struct{}, len(cleanedOpts))
	for _, opt := range cleanedOpts {
		allowed[opt] = struct{}{}
	}

	prevFields := make([]Field, len(s.db.Fields))
	copy(prevFields, s.db.Fields)
	prevRecords := make([]Record, len(s.db.Records))
	for i, r := range s.db.Records {
		prevRecords[i] = cloneRecord(r)
	}

	migratedCount := 0
	for i := range s.db.Records {
		rec := &s.db.Records[i]
		raw, exists := rec.Values[id]
		if !exists {
			continue
		}
		strVal, ok := raw.(string)
		if !ok || strings.TrimSpace(strVal) == "" {
			continue
		}
		changed := false
		if renameMap != nil {
			if target, found := renameMap[strVal]; found {
				trimmedTarget := strings.TrimSpace(target)
				if _, valid := allowed[trimmedTarget]; valid && trimmedTarget != strVal {
					rec.Values[id] = trimmedTarget
					strVal = trimmedTarget
					changed = true
				}
			}
		}
		if clearRemoved {
			if _, ok := allowed[strVal]; !ok {
				rec.Values[id] = ""
				changed = true
			}
		}
		if changed {
			rec.UpdatedAt = time.Now().UTC()
			migratedCount++
		}
	}

	updated := s.db.Fields[idx]
	updated.Options = cleanedOpts
	updated.UpdatedAt = time.Now().UTC()
	s.db.Fields[idx] = updated

	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Fields = prevFields
		s.db.Records = prevRecords
		return Field{}, 0, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return cloneField(updated), migratedCount, nil
}

// ExportFullBackup returns a credential-free backup snapshot containing schema, active records, and trash history.
func (s *Store) ExportFullBackup() map[string]any {
	s.mu.RLock()
	defer s.mu.RUnlock()

	fields := make([]Field, len(s.db.Fields))
	for i, f := range s.db.Fields {
		fields[i] = cloneField(f)
	}
	records := make([]Record, len(s.db.Records))
	for i, r := range s.db.Records {
		records[i] = cloneRecord(r)
	}
	trash := make([]DeletedRecord, len(s.trash.Items))
	for i, item := range s.trash.Items {
		trash[i] = cloneDeletedRecord(item)
	}
	changes := make([]ChangeEntry, len(s.changes.Items))
	for i, item := range s.changes.Items {
		c := item
		diffs := make([]FieldDiff, len(item.Changes))
		copy(diffs, item.Changes)
		c.Changes = diffs
		changes[i] = c
	}
	filters := make([]SavedFilter, len(s.db.SavedFilters))
	copy(filters, s.db.SavedFilters)

	return map[string]any{
		"schemaVersion": currentSchemaVersion,
		"exportedAt":    time.Now().UTC().Format(time.RFC3339),
		"appName":       s.auth.AppName,
		"fields":        fields,
		"records":       records,
		"trash":         trash,
		"changes":       changes,
		"savedFilters":  filters,
	}
}

