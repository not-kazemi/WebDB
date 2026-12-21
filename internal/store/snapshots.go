package store

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

const (
	previewDirName     = "previews"
	maxPreviewBytes    = 2 << 20 // 2 MB
	defaultMaxSnapMB   = 50
	defaultMaxSnapKeep = 30
)

// SnapshotMeta summarizes one stored database snapshot file.
type SnapshotMeta struct {
	Name            string `json:"name"`
	BackupDate      string `json:"backupDate"`
	CreatedAt       string `json:"createdAt"`
	SizeBytes       int64  `json:"sizeBytes"`
	FieldCount      int    `json:"fieldCount"`
	RecordCount     int    `json:"recordCount"`
	TrashCount      int    `json:"trashCount"`
	HasTablePreview bool   `json:"hasTablePreview"`
	HasBoardPreview bool   `json:"hasBoardPreview"`
}

// SnapshotsSummary returns all snapshots along with storage limits and latest timestamps.
type SnapshotsSummary struct {
	Snapshots      []SnapshotMeta `json:"snapshots"`
	Count          int            `json:"count"`
	TotalBytes     int64          `json:"totalBytes"`
	MaxCount       int            `json:"maxCount"`
	MaxMB          int            `json:"maxMb"`
	AtLimit        bool           `json:"atLimit"`
	NearLimit      bool           `json:"nearLimit"`
	LastDailyAt    string         `json:"lastDailyAt,omitempty"`
	LastPreWriteAt string         `json:"lastPreWriteAt,omitempty"`
}

// SetSnapshotLimits configures max snapshot count and total storage limit (in MB).
func (s *Store) SetSnapshotLimits(maxCount, maxMB int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if maxCount < 1 {
		maxCount = defaultMaxSnapKeep
	}
	if maxMB < 5 {
		maxMB = defaultMaxSnapMB
	}
	s.maxDailySnapshots = maxCount
	s.maxDailySnapshotsMB = maxMB
}

func validateSnapshotName(name string) (string, error) {
	clean := strings.TrimSpace(name)
	if clean == "" || strings.ContainsAny(clean, `/\`) || strings.Contains(clean, "..") || filepath.Base(clean) != clean {
		return "", validationError("érvénytelen pillanatkép fájlnév")
	}
	if !strings.HasSuffix(clean, ".json") {
		return "", validationError("csak .json pillanatkép érhető el")
	}
	return clean, nil
}

func (s *Store) previewDir() string {
	return filepath.Join(s.dailyBackupDir, previewDirName)
}

func (s *Store) findPreviewFile(snapName, view string) (path string, mime string, found bool) {
	base := strings.TrimSuffix(snapName, ".json")
	pDir := s.previewDir()
	exts := []struct {
		ext  string
		mime string
	}{
		{".png", "image/png"},
		{".jpg", "image/jpeg"},
		{".webp", "image/webp"},
		{".svg", "image/svg+xml"},
	}
	for _, item := range exts {
		candidate := filepath.Join(pDir, fmt.Sprintf("%s_%s%s", base, view, item.ext))
		if _, err := os.Stat(candidate); err == nil {
			return candidate, item.mime, true
		}
	}
	return "", "", false
}

// ListSnapshots lists daily and manual snapshots newest-first with storage limit status.
func (s *Store) ListSnapshots() SnapshotsSummary {
	s.mu.RLock()
	maxCount := s.maxDailySnapshots
	maxMB := s.maxDailySnapshotsMB
	dailyDir := s.dailyBackupDir
	dbPath := s.dbPath
	s.mu.RUnlock()

	if maxCount <= 0 {
		maxCount = defaultMaxSnapKeep
	}
	if maxMB <= 0 {
		maxMB = defaultMaxSnapMB
	}

	summary := SnapshotsSummary{
		Snapshots: []SnapshotMeta{},
		MaxCount:  maxCount,
		MaxMB:     maxMB,
	}

	if fi, err := os.Stat(dbPath + ".elozo"); err == nil {
		summary.LastPreWriteAt = fi.ModTime().UTC().Format(time.RFC3339)
	}

	entries, err := os.ReadDir(dailyDir)
	if err != nil {
		return summary
	}

	var metas []SnapshotMeta
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if !strings.HasSuffix(name, ".json") || strings.HasSuffix(name, ".elozo") {
			continue
		}
		fullPath := filepath.Join(dailyDir, name)
		fi, err := e.Info()
		if err != nil {
			continue
		}
		meta := SnapshotMeta{
			Name:      name,
			SizeBytes: fi.Size(),
			CreatedAt: fi.ModTime().UTC().Format(time.RFC3339),
		}
		if raw, err := os.ReadFile(fullPath); err == nil {
			var snap DailySnapshot
			if json.Unmarshal(raw, &snap) == nil {
				meta.BackupDate = snap.BackupDate
				if snap.CreatedAt != "" {
					meta.CreatedAt = snap.CreatedAt
				}
				meta.FieldCount = len(snap.Fields)
				meta.RecordCount = len(snap.Records)
				meta.TrashCount = snap.TrashCount
			}
		}
		_, _, meta.HasTablePreview = s.findPreviewFile(name, "table")
		_, _, meta.HasBoardPreview = s.findPreviewFile(name, "board")
		summary.TotalBytes += meta.SizeBytes
		metas = append(metas, meta)
	}

	sort.SliceStable(metas, func(i, j int) bool {
		if metas[i].CreatedAt != metas[j].CreatedAt {
			return metas[i].CreatedAt > metas[j].CreatedAt
		}
		return metas[i].Name > metas[j].Name
	})

	summary.Snapshots = metas
	summary.Count = len(metas)
	if len(metas) > 0 {
		summary.LastDailyAt = metas[0].CreatedAt
	}

	maxBytes := int64(maxMB) * 1024 * 1024
	summary.AtLimit = summary.Count >= maxCount || summary.TotalBytes >= maxBytes
	summary.NearLimit = !summary.AtLimit && (float64(summary.Count) >= float64(maxCount)*0.85 || float64(summary.TotalBytes) >= float64(maxBytes)*0.85)
	return summary
}

// GetSnapshot loads and returns a specific snapshot JSON document.
func (s *Store) GetSnapshot(name string) (DailySnapshot, error) {
	clean, err := validateSnapshotName(name)
	if err != nil {
		return DailySnapshot{}, err
	}
	fullPath := filepath.Join(s.dailyBackupDir, clean)
	raw, err := os.ReadFile(fullPath)
	if err != nil {
		if os.IsNotExist(err) {
			return DailySnapshot{}, ErrNotFound
		}
		return DailySnapshot{}, err
	}
	var snap DailySnapshot
	if err := json.Unmarshal(raw, &snap); err != nil {
		return DailySnapshot{}, fmt.Errorf("a pillanatkép fájl sérült: %w", err)
	}
	if snap.Fields == nil {
		snap.Fields = []Field{}
	}
	if snap.Records == nil {
		snap.Records = []Record{}
	}
	return snap, nil
}

// CreateManualSnapshot writes a timestamped snapshot right now and returns its metadata.
func (s *Store) CreateManualSnapshot() (SnapshotMeta, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now()
	name := fmt.Sprintf("adatbazis_%s_kezzi.json", now.Format("2006-01-02_15-04-05"))
	snapPath := filepath.Join(s.dailyBackupDir, name)
	snap := DailySnapshot{
		SchemaVersion: currentSchemaVersion,
		BackupDate:    now.Format("2006-01-02"),
		CreatedAt:     now.UTC().Format(time.RFC3339),
		Fields:        s.db.Fields,
		Records:       s.db.Records,
		TrashCount:    len(s.trash.Items),
	}
	if err := writeJSONAtomic(snapPath, &snap); err != nil {
		return SnapshotMeta{}, err
	}
	fi, err := os.Stat(snapPath)
	var size int64
	if err == nil {
		size = fi.Size()
	}
	return SnapshotMeta{
		Name:        name,
		BackupDate:  snap.BackupDate,
		CreatedAt:   snap.CreatedAt,
		SizeBytes:   size,
		FieldCount:  len(snap.Fields),
		RecordCount: len(snap.Records),
		TrashCount:  snap.TrashCount,
	}, nil
}

// DeleteSnapshot removes a snapshot file and any attached preview images.
func (s *Store) DeleteSnapshot(name string) error {
	clean, err := validateSnapshotName(name)
	if err != nil {
		return err
	}
	fullPath := filepath.Join(s.dailyBackupDir, clean)
	if err := os.Remove(fullPath); err != nil {
		if os.IsNotExist(err) {
			return ErrNotFound
		}
		return err
	}
	base := strings.TrimSuffix(clean, ".json")
	for _, view := range []string{"table", "board"} {
		for _, ext := range []string{".png", ".jpg", ".webp", ".svg"} {
			_ = os.Remove(filepath.Join(s.previewDir(), fmt.Sprintf("%s_%s%s", base, view, ext)))
		}
	}
	return nil
}

// PruneOldSnapshots deletes older snapshot files beyond keepCount and returns how many were removed.
func (s *Store) PruneOldSnapshots(keepCount int) (int, error) {
	if keepCount < 1 {
		keepCount = 1
	}
	summary := s.ListSnapshots()
	if summary.Count <= keepCount {
		return 0, nil
	}
	removed := 0
	for _, meta := range summary.Snapshots[keepCount:] {
		if err := s.DeleteSnapshot(meta.Name); err == nil {
			removed++
		}
	}
	return removed, nil
}

// SaveSnapshotPreview attaches a table or board preview image to an existing snapshot.
func (s *Store) SaveSnapshotPreview(name, view, mime string, data []byte) error {
	clean, err := validateSnapshotName(name)
	if err != nil {
		return err
	}
	if view != "table" && view != "board" {
		return validationError("érvénytelen nézetazonosító a képhez")
	}
	if len(data) == 0 || len(data) > maxPreviewBytes {
		return validationError("a nézetkép mérete érvénytelen (max 2 MB)")
	}
	if _, err := os.Stat(filepath.Join(s.dailyBackupDir, clean)); err != nil {
		return ErrNotFound
	}

	ext := ".png"
	switch strings.ToLower(strings.TrimSpace(mime)) {
	case "image/svg+xml":
		ext = ".svg"
	case "image/jpeg":
		ext = ".jpg"
	case "image/webp":
		ext = ".webp"
	case "image/png", "":
		ext = ".png"
	default:
		return validationError("nem támogatott képformátum")
	}

	pDir := s.previewDir()
	if err := os.MkdirAll(pDir, 0o755); err != nil {
		return err
	}
	base := strings.TrimSuffix(clean, ".json")
	for _, oldExt := range []string{".png", ".jpg", ".webp", ".svg"} {
		_ = os.Remove(filepath.Join(pDir, fmt.Sprintf("%s_%s%s", base, view, oldExt)))
	}
	target := filepath.Join(pDir, fmt.Sprintf("%s_%s%s", base, view, ext))
	return os.WriteFile(target, data, 0o600)
}

// GetSnapshotPreview reads the stored table or board preview image for a snapshot.
func (s *Store) GetSnapshotPreview(name, view string) ([]byte, string, error) {
	clean, err := validateSnapshotName(name)
	if err != nil {
		return nil, "", err
	}
	if view != "table" && view != "board" {
		return nil, "", validationError("érvénytelen nézetazonosító")
	}
	path, mime, found := s.findPreviewFile(clean, view)
	if !found {
		return nil, "", ErrNotFound
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, "", err
	}
	return data, mime, nil
}
