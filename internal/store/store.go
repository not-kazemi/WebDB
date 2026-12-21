package store

import (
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
	"time"

	"webdb/internal/auth"
)

const (
	currentSchemaVersion = 1

	activeDBFileName   = "adatbazis.json"
	authConfigFileName = "beallitasok.json"
	backupDirName      = "biztonsagi_mentes"
	trashFileName      = "torolt_adatok_mentes.json"
	journalFileName    = "torlesi_naplo.jsonl"
)

var (
	// ErrAlreadyInitialized indicates the initial passcode has already been configured.
	ErrAlreadyInitialized = errors.New("a jelszó már korábban be lett állítva")
	// ErrNotInitialized indicates no passcode exists yet.
	ErrNotInitialized = errors.New("még nincs beállítva jelszó")
	// ErrInvalidPasscode indicates a wrong passcode was supplied.
	ErrInvalidPasscode = errors.New("hibás jelszó")
	// ErrNotFound indicates the requested field or record does not exist.
	ErrNotFound = errors.New("a kért elem nem található")
	// ErrValidation indicates user input failed Hungarian validation rules.
	ErrValidation = errors.New("érvénytelen adat")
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

// Store persists active data, auth config, and separate soft-delete backups safely on disk.
type Store struct {
	mu          sync.RWMutex
	dataDir     string
	dbPath      string
	authPath    string
	backupDir   string
	trashPath   string
	journalPath string

	db   ActiveDatabase
	auth AuthConfig
	trash TrashBackup
}

// Open initializes or loads the database, auth settings, and backup files from dataDir.
func Open(dataDir string) (*Store, error) {
	absDir, err := filepath.Abs(dataDir)
	if err != nil {
		return nil, err
	}
	backupDir := filepath.Join(absDir, backupDirName)
	if err := os.MkdirAll(absDir, 0o755); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(backupDir, 0o755); err != nil {
		return nil, err
	}

	s := &Store{
		dataDir:     absDir,
		dbPath:      filepath.Join(absDir, activeDBFileName),
		authPath:    filepath.Join(absDir, authConfigFileName),
		backupDir:   backupDir,
		trashPath:   filepath.Join(backupDir, trashFileName),
		journalPath: filepath.Join(backupDir, journalFileName),
		db: ActiveDatabase{
			SchemaVersion: currentSchemaVersion,
			Fields:        []Field{},
			Records:       []Record{},
		},
		auth: AuthConfig{
			Sessions: make(map[string]Session),
		},
		trash: TrashBackup{
			SchemaVersion: currentSchemaVersion,
			Items:         []DeletedRecord{},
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

	if err := readJSONIfExists(s.authPath, &s.auth); err != nil {
		return nil, fmt.Errorf("nem sikerült betölteni a beállításokat (%s): %w", s.authPath, err)
	}
	if s.auth.Sessions == nil {
		s.auth.Sessions = make(map[string]Session)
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

	// Prune expired sessions or sessions from an older authVersion on startup.
	if s.pruneSessionsLocked(time.Now()) {
		if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
			return nil, err
		}
	}

	return s, nil
}

// DataDir returns the absolute path holding active data files.
func (s *Store) DataDir() string {
	return s.dataDir
}

// BackupDir returns the absolute path holding soft-deleted backup files.
func (s *Store) BackupDir() string {
	return s.backupDir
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

func cloneField(f Field) Field {
	if f.Options != nil {
		opts := make([]string, len(f.Options))
		copy(opts, f.Options)
		f.Options = opts
	}
	return f
}

func cloneRecord(r Record) Record {
	r.Values = cloneMap(r.Values)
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

func (s *Store) createSessionLocked(clientInfo string, now time.Time) (string, error) {
	rawToken, tokenHash, err := auth.NewSessionToken()
	if err != nil {
		return "", err
	}
	sessID, err := newID("sess")
	if err != nil {
		return "", err
	}
	s.pruneSessionsLocked(now)
	s.auth.Sessions[tokenHash] = Session{
		ID:          sessID,
		AuthVersion: s.auth.AuthVersion,
		CreatedAt:   now,
		LastSeenAt:  now,
		ExpiresAt:   now.Add(auth.SessionTTL),
		ClientInfo:  strings.TrimSpace(clientInfo),
	}
	return rawToken, nil
}

// IsInitialized reports whether a passcode has been configured.
func (s *Store) IsInitialized() bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.auth.PasscodeHash != ""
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

// SetupPasscode configures the initial database name and passcode on first launch and opens the first session.
func (s *Store) SetupPasscode(appName, passcode, clientInfo string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.auth.PasscodeHash != "" {
		return "", ErrAlreadyInitialized
	}
	trimmedName, err := validateAppName(appName)
	if err != nil {
		return "", err
	}
	if len([]rune(passcode)) < 4 {
		return "", validationError("a jelszónak legalább 4 karakter hosszúnak kell lennie")
	}

	hashHex, saltHex, iterations, err := auth.HashPasscode(passcode)
	if err != nil {
		return "", err
	}

	now := time.Now().UTC()
	s.auth = AuthConfig{
		AppName:      trimmedName,
		PasscodeHash: hashHex,
		PasscodeSalt: saltHex,
		Iterations:   iterations,
		AuthVersion:  1,
		UpdatedAt:    now,
		Sessions:     make(map[string]Session),
	}
	rawToken, err := s.createSessionLocked(clientInfo, now)
	if err != nil {
		return "", err
	}
	if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
		return "", err
	}
	return rawToken, nil
}

// UpdateAppName updates and persists the database display name.
func (s *Store) UpdateAppName(name string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.auth.PasscodeHash == "" {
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

// Login validates the passcode and creates a new session token.
func (s *Store) Login(passcode, clientInfo string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.auth.PasscodeHash == "" {
		return "", ErrNotInitialized
	}
	if !auth.VerifyPasscode(passcode, s.auth.PasscodeHash, s.auth.PasscodeSalt, s.auth.Iterations) {
		return "", ErrInvalidPasscode
	}

	rawToken, err := s.createSessionLocked(clientInfo, time.Now().UTC())
	if err != nil {
		return "", err
	}
	if err := writeJSONAtomic(s.authPath, &s.auth); err != nil {
		return "", err
	}
	return rawToken, nil
}

// ValidateSession verifies a raw cookie token against active sessions and current AuthVersion.
func (s *Store) ValidateSession(rawToken string) (Session, bool) {
	if rawToken == "" {
		return Session{}, false
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	if s.auth.PasscodeHash == "" {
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

// ChangePasscode updates the passcode, increments AuthVersion, and invalidates ALL sessions.
func (s *Store) ChangePasscode(currentPasscode, newPasscode string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	if s.auth.PasscodeHash == "" {
		return ErrNotInitialized
	}
	if !auth.VerifyPasscode(currentPasscode, s.auth.PasscodeHash, s.auth.PasscodeSalt, s.auth.Iterations) {
		return ErrInvalidPasscode
	}
	if len([]rune(newPasscode)) < 4 {
		return validationError("az új jelszónak legalább 4 karakter hosszúnak kell lennie")
	}

	hashHex, saltHex, iterations, err := auth.HashPasscode(newPasscode)
	if err != nil {
		return err
	}

	s.auth.PasscodeHash = hashHex
	s.auth.PasscodeSalt = saltHex
	s.auth.Iterations = iterations
	s.auth.AuthVersion++
	s.auth.UpdatedAt = time.Now().UTC()
	s.auth.Sessions = make(map[string]Session)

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

// CreateField adds a new dynamic field to the database schema.
func (s *Store) CreateField(name string, ftype FieldType, required bool, options []string) (Field, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		return Field{}, validationError("a mező neve nem lehet üres")
	}
	if len([]rune(trimmedName)) > 80 {
		return Field{}, validationError("a mező neve legfeljebb 80 karakter lehet")
	}
	if !ftype.IsValid() {
		return Field{}, validationError("ismeretlen mezőtípus")
	}

	for _, existing := range s.db.Fields {
		if !existing.Archived && strings.EqualFold(existing.Name, trimmedName) {
			return Field{}, validationError("már létezik ilyen nevű mező")
		}
	}

	var cleanedOpts []string
	if ftype == FieldSelect {
		cleanedOpts = cleanOptions(options)
		if len(cleanedOpts) == 0 {
			return Field{}, validationError("a legördülő listához legalább egy választható értéket meg kell adni")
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
		ID:        id,
		Name:      trimmedName,
		Type:      ftype,
		Required:  required,
		Options:   cleanedOpts,
		Order:     maxOrder + 1,
		CreatedAt: now,
		UpdatedAt: now,
	}

	s.db.Fields = append(s.db.Fields, field)
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Fields = s.db.Fields[:len(s.db.Fields)-1]
		return Field{}, err
	}
	return cloneField(field), nil
}

// UpdateField updates field metadata while keeping Field.ID immutable so existing record values survive.
func (s *Store) UpdateField(id, name string, ftype FieldType, required bool, options []string) (Field, error) {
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

	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		return Field{}, validationError("a mező neve nem lehet üres")
	}
	if len([]rune(trimmedName)) > 80 {
		return Field{}, validationError("a mező neve legfeljebb 80 karakter lehet")
	}
	if !ftype.IsValid() {
		return Field{}, validationError("ismeretlen mezőtípus")
	}

	for i, existing := range s.db.Fields {
		if i != idx && !existing.Archived && strings.EqualFold(existing.Name, trimmedName) {
			return Field{}, validationError("már létezik ilyen nevű mező")
		}
	}

	var cleanedOpts []string
	if ftype == FieldSelect {
		cleanedOpts = cleanOptions(options)
		if len(cleanedOpts) == 0 {
			return Field{}, validationError("a legördülő listához legalább egy választható értéket meg kell adni")
		}
	}

	prev := s.db.Fields[idx]
	updated := prev
	updated.Name = trimmedName
	updated.Type = ftype
	updated.Required = required
	updated.Options = cleanedOpts
	updated.UpdatedAt = time.Now().UTC()

	s.db.Fields[idx] = updated
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Fields[idx] = prev
		return Field{}, err
	}
	return cloneField(updated), nil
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

	// Keep any active field not listed at the end in its previous order.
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
			// Accept Hungarian comma decimal separator and spaces.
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

// CreateRecord validates and inserts a new record into the active database.
func (s *Store) CreateRecord(values map[string]any) (Record, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	activeFields := s.listActiveFieldsLocked()
	if len(activeFields) == 0 {
		return Record{}, validationError("először hozzon létre legalább egy mezőt a „Mezők kezelése” ablakban")
	}

	normalized := make(map[string]any, len(activeFields))
	for _, f := range activeFields {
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

	id, err := newID("rec")
	if err != nil {
		return Record{}, err
	}
	now := time.Now().UTC()
	rec := Record{
		ID:        id,
		Values:    normalized,
		CreatedAt: now,
		UpdatedAt: now,
	}

	s.db.Records = append(s.db.Records, rec)
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records = s.db.Records[:len(s.db.Records)-1]
		return Record{}, err
	}
	return cloneRecord(rec), nil
}

// UpdateRecord updates active field values on an existing record while preserving archived keys.
func (s *Store) UpdateRecord(id string, values map[string]any) (Record, error) {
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
	merged := cloneMap(prev.Values)

	for _, f := range s.listActiveFieldsLocked() {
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

	updated := Record{
		ID:        prev.ID,
		Values:    merged,
		CreatedAt: prev.CreatedAt,
		UpdatedAt: time.Now().UTC(),
	}
	s.db.Records[idx] = updated
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records[idx] = prev
		return Record{}, err
	}
	return cloneRecord(updated), nil
}

// SoftDeleteRecord removes a record from active storage and writes a snapshot into the separate backup store and journal.
func (s *Store) SoftDeleteRecord(id string) (DeletedRecord, error) {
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

	return cloneDeletedRecord(deleted), nil
}

// RestoreRecord moves a soft-removed record from backup back into the active database.
// The append-only journal remains untouched as permanent worst-case history.
func (s *Store) RestoreRecord(id string) (Record, error) {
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
	restored := Record{
		ID:        item.ID,
		Values:    cloneMap(item.Values),
		CreatedAt: item.CreatedAt,
		UpdatedAt: time.Now().UTC(),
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

	return cloneRecord(restored), nil
}
