package store

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// ImportResult summarizes a JSON import operation.
type ImportResult struct {
	Mode          string `json:"mode"`
	FieldsAdded   int    `json:"fieldsAdded"`
	FieldsUpdated int    `json:"fieldsUpdated"`
	RecordsAdded  int    `json:"recordsAdded"`
	RecordsMerged int    `json:"recordsMerged"`
	TrashAdded    int    `json:"trashAdded"`
}

// BulkCreateRecords validates and inserts multiple records atomically.
func (s *Store) BulkCreateRecords(items []map[string]any, actor, actorID string) ([]Record, error) {
	if len(items) == 0 {
		return []Record{}, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	activeFields := s.listActiveFieldsLocked()
	if len(activeFields) == 0 {
		return nil, validationError("először hozzon létre legalább egy mezőt")
	}

	prevRecords := make([]Record, len(s.db.Records))
	for i, r := range s.db.Records {
		prevRecords[i] = cloneRecord(r)
	}

	actorName := strings.TrimSpace(actor)
	if actorID == "" {
		actorID = s.lookupPartyIDByNameLocked(actorName)
	}
	now := time.Now().UTC()
	created := make([]Record, 0, len(items))
	nextOrder := s.maxBoardOrderLocked() + 1000

	for _, rawValues := range items {
		normalized := make(map[string]any, len(activeFields))
		for _, f := range activeFields {
			if f.Type == FieldFormula {
				continue
			}
			var raw any
			if rawValues != nil {
				raw = rawValues[f.ID]
			}
			val, err := normalizeValueForField(f, raw)
			if err != nil {
				s.db.Records = prevRecords
				return nil, err
			}
			normalized[f.ID] = val
		}
		if err := s.evalInlineNumberExpressionsLocked(activeFields, normalized); err != nil {
			s.db.Records = prevRecords
			return nil, err
		}

		id, err := newID("rec")
		if err != nil {
			s.db.Records = prevRecords
			return nil, err
		}
		rec := Record{
			ID:          id,
			Values:      normalized,
			BoardOrder:  nextOrder,
			CreatedAt:   now,
			UpdatedAt:   now,
			CreatedBy:   actorName,
			CreatedByID: actorID,
			UpdatedBy:   actorName,
			UpdatedByID: actorID,
		}
		nextOrder += 1000
		s.recomputeFormulasLocked(&rec, activeFields)
		s.db.Records = append(s.db.Records, rec)
		created = append(created, cloneRecord(rec))
	}

	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records = prevRecords
		return nil, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return created, nil
}

// BulkUpdateRecords applies patchValues to multiple records atomically and records field-level diffs.
func (s *Store) BulkUpdateRecords(ids []string, patchValues map[string]any, actor, actorID string) ([]Record, error) {
	if len(ids) == 0 || len(patchValues) == 0 {
		return []Record{}, nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	targetSet := make(map[string]struct{}, len(ids))
	for _, id := range ids {
		targetSet[id] = struct{}{}
	}

	activeFields := s.listActiveFieldsLocked()
	fieldByID := make(map[string]Field, len(activeFields))
	for _, f := range activeFields {
		fieldByID[f.ID] = f
	}

	prevRecords := make([]Record, len(s.db.Records))
	for i, r := range s.db.Records {
		prevRecords[i] = cloneRecord(r)
	}
	prevChanges := make([]ChangeEntry, len(s.changes.Items))
	copy(prevChanges, s.changes.Items)

	actorName := strings.TrimSpace(actor)
	if actorID == "" {
		actorID = s.lookupPartyIDByNameLocked(actorName)
	}
	now := time.Now().UTC()
	var updatedList []Record
	var newChanges []ChangeEntry

	for i := range s.db.Records {
		rec := &s.db.Records[i]
		if _, ok := targetSet[rec.ID]; !ok {
			continue
		}
		prev := cloneRecord(*rec)
		merged := cloneMap(prev.Values)
		for fID, rawVal := range patchValues {
			f, exists := fieldByID[fID]
			if !exists || f.Type == FieldFormula {
				continue
			}
			val, err := normalizeValueForField(f, rawVal)
			if err != nil {
				s.db.Records = prevRecords
				return nil, err
			}
			merged[fID] = val
		}
		if err := s.evalInlineNumberExpressionsLocked(activeFields, merged); err != nil {
			s.db.Records = prevRecords
			return nil, err
		}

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
		if len(diffs) > 0 {
			if cid, err := newID("chg"); err == nil {
				newChanges = append(newChanges, ChangeEntry{
					ID:          cid,
					RecordID:    updated.ID,
					RecordLabel: summarizeRecordLabel(activeFields, updated.Values),
					ChangedAt:   now,
					ChangedBy:   actorName,
					Changes:     diffs,
				})
			}
		}
		*rec = updated
		updatedList = append(updatedList, cloneRecord(updated))
	}

	if len(updatedList) == 0 {
		return []Record{}, nil
	}

	if len(newChanges) > 0 {
		s.changes.Items = append(newChanges, s.changes.Items...)
		if len(s.changes.Items) > maxChangesHistory {
			s.changes.Items = s.changes.Items[:maxChangesHistory]
		}
		if err := writeJSONAtomic(s.changesPath, &s.changes); err != nil {
			s.db.Records = prevRecords
			s.changes.Items = prevChanges
			return nil, err
		}
	}

	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records = prevRecords
		s.changes.Items = prevChanges
		return nil, err
	}
	s.maybeWriteDailyBackupLocked(time.Now())
	return updatedList, nil
}

// BulkDeleteRecords soft-deletes multiple records safely into trash and journal.
func (s *Store) BulkDeleteRecords(ids []string, actor string) ([]DeletedRecord, error) {
	if len(ids) == 0 {
		return []DeletedRecord{}, nil
	}
	deleted := make([]DeletedRecord, 0, len(ids))
	for _, id := range ids {
		item, err := s.SoftDeleteRecord(id, actor)
		if err == nil {
			deleted = append(deleted, item)
		}
	}
	return deleted, nil
}

// BulkDuplicateRecords clones multiple existing records right after their originals.
func (s *Store) BulkDuplicateRecords(ids []string, actor, actorID string) ([]Record, error) {
	if len(ids) == 0 {
		return []Record{}, nil
	}
	items := make([]map[string]any, 0, len(ids))
	s.mu.RLock()
	for _, id := range ids {
		for _, r := range s.db.Records {
			if r.ID == id {
				items = append(items, cloneMap(r.Values))
				break
			}
		}
	}
	s.mu.RUnlock()
	return s.BulkCreateRecords(items, actor, actorID)
}

// ReorderRecords assigns sequential BoardOrder values (1000, 2000, ...) to orderedIDs and,
// when fieldID is provided, ensures those records reside in columnValue.
func (s *Store) ReorderRecords(fieldID, columnValue string, orderedIDs []string, actor string) error {
	if len(orderedIDs) == 0 {
		return nil
	}
	s.mu.Lock()
	defer s.mu.Unlock()

	prevRecords := make([]Record, len(s.db.Records))
	for i, r := range s.db.Records {
		prevRecords[i] = cloneRecord(r)
	}
	activeFields := s.listActiveFieldsLocked()
	var groupField *Field
	if strings.TrimSpace(fieldID) != "" {
		for i := range activeFields {
			if activeFields[i].ID == fieldID {
				groupField = &activeFields[i]
				break
			}
		}
	}

	idxByID := make(map[string]int, len(s.db.Records))
	for i, r := range s.db.Records {
		idxByID[r.ID] = i
	}

	actorName := strings.TrimSpace(actor)
	actorID := s.lookupPartyIDByNameLocked(actorName)
	now := time.Now().UTC()
	seen := make(map[string]struct{}, len(orderedIDs))
	changed := false
	order := 1000.0

	for _, id := range orderedIDs {
		if _, dup := seen[id]; dup {
			continue
		}
		seen[id] = struct{}{}
		idx, ok := idxByID[id]
		if !ok {
			continue
		}
		rec := &s.db.Records[idx]
		rec.BoardOrder = order
		order += 1000
		changed = true

		if groupField != nil {
			cur := strings.TrimSpace(fmt.Sprint(rec.Values[groupField.ID]))
			if rec.Values[groupField.ID] == nil {
				cur = ""
			}
			if cur != columnValue {
				prevVal := rec.Values[groupField.ID]
				rec.Values[groupField.ID] = columnValue
				rec.UpdatedAt = now
				if actorName != "" {
					rec.UpdatedBy = actorName
					rec.UpdatedByID = actorID
				}
				if cid, err := newID("chg"); err == nil {
					entry := ChangeEntry{
						ID:          cid,
						RecordID:    rec.ID,
						RecordLabel: summarizeRecordLabel(activeFields, rec.Values),
						ChangedAt:   now,
						ChangedBy:   actorName,
						Changes: []FieldDiff{
							{FieldID: groupField.ID, FieldName: groupField.Name, OldValue: prevVal, NewValue: columnValue},
						},
					}
					s.changes.Items = append([]ChangeEntry{entry}, s.changes.Items...)
					if len(s.changes.Items) > maxChangesHistory {
						s.changes.Items = s.changes.Items[:maxChangesHistory]
					}
					_ = writeJSONAtomic(s.changesPath, &s.changes)
				}
			}
		}
	}

	if !changed {
		return nil
	}
	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db.Records = prevRecords
		return err
	}
	return nil
}

// ImportJSON imports an exported WebDB backup JSON payload in "replace" or "merge" mode.
// A safety snapshot is always created before modifying active data.
func (s *Store) ImportJSON(payload []byte, mode, actor string) (ImportResult, error) {
	mode = strings.ToLower(strings.TrimSpace(mode))
	if mode != "replace" && mode != "merge" {
		return ImportResult{}, validationError("érvénytelen importálási mód (várt: replace vagy merge)")
	}

	var parsed struct {
		SchemaVersion int             `json:"schemaVersion"`
		AppName       string          `json:"appName"`
		Fields        []Field         `json:"fields"`
		Records       []Record        `json:"records"`
		Trash         []DeletedRecord `json:"trash"`
		SavedFilters  []SavedFilter   `json:"savedFilters"`
	}
	dec := json.NewDecoder(bytes.NewReader(payload))
	dec.UseNumber()
	if err := dec.Decode(&parsed); err != nil {
		return ImportResult{}, validationError("érvénytelen JSON mentési fájl")
	}
	if parsed.Fields == nil && parsed.Records == nil {
		return ImportResult{}, validationError("a JSON fájl nem tartalmaz mezőket vagy sorokat")
	}

	// Safety snapshot before mutating state.
	if _, err := s.CreateManualSnapshot(); err != nil {
		return ImportResult{}, fmt.Errorf("nem sikerült biztonsági mentést készíteni importálás előtt: %w", err)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	prevDB := ActiveDatabase{
		SchemaVersion: s.db.SchemaVersion,
		Fields:        make([]Field, len(s.db.Fields)),
		Records:       make([]Record, len(s.db.Records)),
		SavedFilters:  append([]SavedFilter(nil), s.db.SavedFilters...),
	}
	for i, f := range s.db.Fields {
		prevDB.Fields[i] = cloneField(f)
	}
	for i, r := range s.db.Records {
		prevDB.Records[i] = cloneRecord(r)
	}
	prevTrash := make([]DeletedRecord, len(s.trash.Items))
	copy(prevTrash, s.trash.Items)

	result := ImportResult{Mode: mode}
	now := time.Now().UTC()

	if mode == "replace" {
		nextFields := make([]Field, 0, len(parsed.Fields))
		for _, f := range parsed.Fields {
			if f.ID == "" || strings.TrimSpace(f.Name) == "" || !f.Type.IsValid() {
				continue
			}
			nextFields = append(nextFields, cloneField(f))
			result.FieldsAdded++
		}
		nextRecords := make([]Record, 0, len(parsed.Records))
		for _, r := range parsed.Records {
			if r.ID == "" {
				if id, err := newID("rec"); err == nil {
					r.ID = id
				}
			}
			if r.Values == nil {
				r.Values = map[string]any{}
			}
			if r.CreatedAt.IsZero() {
				r.CreatedAt = now
			}
			if r.UpdatedAt.IsZero() {
				r.UpdatedAt = now
			}
			if r.CreatedBy == "" {
				r.CreatedBy = strings.TrimSpace(actor)
			}
			nextRecords = append(nextRecords, r)
			result.RecordsAdded++
		}
		s.db = ActiveDatabase{
			SchemaVersion: currentSchemaVersion,
			Fields:        nextFields,
			Records:       nextRecords,
			SavedFilters:  parsed.SavedFilters,
		}
		if parsed.Trash != nil {
			s.trash.Items = parsed.Trash
			result.TrashAdded = len(parsed.Trash)
		}
	} else {
		// Merge mode: preserve existing IDs; add new fields and merge/add records by ID.
		fieldIdx := make(map[string]int, len(s.db.Fields))
		for i, f := range s.db.Fields {
			fieldIdx[f.ID] = i
		}
		for _, f := range parsed.Fields {
			if f.ID == "" || strings.TrimSpace(f.Name) == "" || !f.Type.IsValid() {
				continue
			}
			if idx, ok := fieldIdx[f.ID]; ok {
				s.db.Fields[idx] = cloneField(f)
				result.FieldsUpdated++
			} else {
				fieldIdx[f.ID] = len(s.db.Fields)
				s.db.Fields = append(s.db.Fields, cloneField(f))
				result.FieldsAdded++
			}
		}

		recIdx := make(map[string]int, len(s.db.Records))
		for i, r := range s.db.Records {
			recIdx[r.ID] = i
		}
		for _, r := range parsed.Records {
			if r.Values == nil {
				r.Values = map[string]any{}
			}
			if r.CreatedAt.IsZero() {
				r.CreatedAt = now
			}
			if r.UpdatedAt.IsZero() {
				r.UpdatedAt = now
			}
			if idx, ok := recIdx[r.ID]; ok && r.ID != "" {
				merged := cloneMap(s.db.Records[idx].Values)
				for k, v := range r.Values {
					merged[k] = v
				}
				s.db.Records[idx].Values = merged
				s.db.Records[idx].UpdatedAt = now
				result.RecordsMerged++
			} else {
				if r.ID == "" {
					if id, err := newID("rec"); err == nil {
						r.ID = id
					}
				}
				recIdx[r.ID] = len(s.db.Records)
				s.db.Records = append(s.db.Records, r)
				result.RecordsAdded++
			}
		}

		trashIDs := make(map[string]struct{}, len(s.trash.Items))
		for _, t := range s.trash.Items {
			trashIDs[t.ID] = struct{}{}
		}
		for _, t := range parsed.Trash {
			if _, ok := trashIDs[t.ID]; !ok {
				s.trash.Items = append(s.trash.Items, t)
				trashIDs[t.ID] = struct{}{}
				result.TrashAdded++
			}
		}

		if len(parsed.SavedFilters) > 0 {
			filterIDs := make(map[string]struct{}, len(s.db.SavedFilters))
			for _, sf := range s.db.SavedFilters {
				filterIDs[sf.ID] = struct{}{}
			}
			for _, sf := range parsed.SavedFilters {
				if _, ok := filterIDs[sf.ID]; !ok {
					s.db.SavedFilters = append(s.db.SavedFilters, sf)
					filterIDs[sf.ID] = struct{}{}
				}
			}
		}
	}

	activeFields := s.listActiveFieldsLocked()
	for i := range s.db.Records {
		normalizeImportedRecordTypes(activeFields, &s.db.Records[i])
		s.recomputeFormulasLocked(&s.db.Records[i], activeFields)
	}

	if err := writeJSONAtomic(s.dbPath, &s.db); err != nil {
		s.db = prevDB
		s.trash.Items = prevTrash
		return ImportResult{}, err
	}
	if err := writeJSONAtomic(s.trashPath, &s.trash); err != nil {
		s.db = prevDB
		s.trash.Items = prevTrash
		return ImportResult{}, err
	}

	if strings.TrimSpace(parsed.AppName) != "" && mode == "replace" {
		if trimmed, err := validateAppName(parsed.AppName); err == nil {
			s.auth.AppName = trimmed
			_ = writeJSONAtomic(s.authPath, &s.auth)
		}
	}
	return result, nil
}

func normalizeImportedRecordTypes(fields []Field, rec *Record) {
	if rec.Values == nil {
		rec.Values = map[string]any{}
	}
	for _, f := range fields {
		if f.Type != FieldNumber {
			continue
		}
		if num, ok := rec.Values[f.ID].(json.Number); ok {
			if fl, err := num.Float64(); err == nil {
				rec.Values[f.ID] = fl
			}
		}
	}
}

// ExportMigrationZip builds a portable zip archive of the database, backups, settings (sessions stripped),
// and optionally the program binary and helper scripts for moving to another PC.
func (s *Store) ExportMigrationZip(includeAuth, includeProgram bool, exeDir string) ([]byte, error) {
	s.mu.RLock()
	dataDir := s.dataDir
	authCopy := s.auth
	s.mu.RUnlock()

	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)

	addBytes := func(name string, data []byte) error {
		w, err := zw.Create(filepath.ToSlash(name))
		if err != nil {
			return err
		}
		_, err = w.Write(data)
		return err
	}

	// Write current adatbazis.json from disk (or serialized fallback).
	if raw, err := os.ReadFile(filepath.Join(dataDir, activeDBFileName)); err == nil {
		if err := addBytes(activeDBFileName, raw); err != nil {
			return nil, err
		}
	}
	if raw, err := os.ReadFile(filepath.Join(dataDir, "webdb_config.json")); err == nil {
		if err := addBytes("webdb_config.json", raw); err != nil {
			return nil, err
		}
	}
	if includeAuth {
		authCopy.Sessions = make(map[string]Session)
		if b, err := json.MarshalIndent(authCopy, "", "  "); err == nil {
			if err := addBytes(authConfigFileName, append(b, '\n')); err != nil {
				return nil, err
			}
		}
	}

	// Include biztonsagi_mentes/ recursively (skipping .tmp).
	backupRoot := filepath.Join(dataDir, backupDirName)
	if _, err := os.Stat(backupRoot); err == nil {
		_ = filepath.WalkDir(backupRoot, func(path string, d fs.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return nil
			}
			if strings.HasSuffix(d.Name(), ".tmp") {
				return nil
			}
			rel, err := filepath.Rel(dataDir, path)
			if err != nil {
				return nil
			}
			data, err := os.ReadFile(path)
			if err != nil {
				return nil
			}
			return addBytes(rel, data)
		})
	}

	if includeProgram && strings.TrimSpace(exeDir) != "" {
		progNames := []string{"WebDB.exe", "HASZNALAT.md", "tuzfal_engedelyezes.bat", "automatikus_inditas.bat", "jelszo_visszaallitas.bat"}
		for _, pn := range progNames {
			p := filepath.Join(exeDir, pn)
			if data, err := os.ReadFile(p); err == nil {
				if err := addBytes("program/"+pn, data); err != nil {
					return nil, err
				}
			}
		}
	}

	manifest := map[string]any{
		"app":           "WebDB",
		"exportedAt":    time.Now().UTC().Format(time.RFC3339),
		"includeAuth":   includeAuth,
		"includeProg":   includeProgram,
		"schemaVersion": currentSchemaVersion,
	}
	if mb, err := json.MarshalIndent(manifest, "", "  "); err == nil {
		_ = addBytes("migration_manifest.json", append(mb, '\n'))
	}

	if err := zw.Close(); err != nil {
		return nil, err
	}
	return buf.Bytes(), nil
}

// ImportMigrationZip validates a portable WebDB migration archive (with zip-slip & JSON checks),
// snapshots the existing data dir, extracts validated files, and reloads state in memory.
func (s *Store) ImportMigrationZip(zipBytes []byte) error {
	zr, err := zip.NewReader(bytes.NewReader(zipBytes), int64(len(zipBytes)))
	if err != nil {
		return validationError("érvénytelen ZIP migrációs fájl")
	}

	const maxEntryBytes = 64 << 20
	staged := make(map[string][]byte)

	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			continue
		}
		cleanRel := filepath.ToSlash(filepath.Clean(f.Name))
		if cleanRel == "." || strings.HasPrefix(cleanRel, "/") || strings.HasPrefix(cleanRel, "../") || strings.Contains(cleanRel, "/../") || strings.Contains(cleanRel, ":") {
			return validationError("biztonsági okból elutasítva: érvénytelen útvonal a ZIP fájlban")
		}
		if strings.HasPrefix(cleanRel, "program/") || cleanRel == "migration_manifest.json" || cleanRel == "webdb.instance.json" {
			continue
		}
		rc, err := f.Open()
		if err != nil {
			return err
		}
		data, err := io.ReadAll(io.LimitReader(rc, maxEntryBytes+1))
		_ = rc.Close()
		if err != nil {
			return err
		}
		if len(data) > maxEntryBytes {
			return validationError("túl nagy fájl a ZIP archívumban")
		}
		if strings.HasSuffix(strings.ToLower(cleanRel), ".json") {
			var probe any
			if err := json.Unmarshal(data, &probe); err != nil {
				return validationError(fmt.Sprintf("sérült JSON fájl a ZIP archívumban: %s", cleanRel))
			}
		}
		staged[cleanRel] = data
	}

	if _, hasDB := staged[activeDBFileName]; !hasDB {
		return validationError("a ZIP archívumban nem található az adatbazis.json fájl")
	}

	// Backup current active state before overwriting.
	_, _ = s.CreateManualSnapshot()

	s.mu.Lock()
	defer s.mu.Unlock()

	for rel, data := range staged {
		dest := filepath.Join(s.dataDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(dest), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(dest, data, 0o600); err != nil {
			return err
		}
	}

	// Reload in-memory structures cleanly.
	var nextDB ActiveDatabase
	if err := readJSONIfExists(s.dbPath, &nextDB); err != nil {
		return err
	}
	if nextDB.Fields == nil {
		nextDB.Fields = []Field{}
	}
	if nextDB.Records == nil {
		nextDB.Records = []Record{}
	}
	nextDB.SchemaVersion = currentSchemaVersion
	s.db = nextDB

	var nextTrash TrashBackup
	if err := readJSONIfExists(s.trashPath, &nextTrash); err == nil {
		if nextTrash.Items == nil {
			nextTrash.Items = []DeletedRecord{}
		}
		nextTrash.SchemaVersion = currentSchemaVersion
		s.trash = nextTrash
	}

	var nextChanges ChangesBackup
	if err := readJSONIfExists(s.changesPath, &nextChanges); err == nil {
		if nextChanges.Items == nil {
			nextChanges.Items = []ChangeEntry{}
		}
		nextChanges.SchemaVersion = currentSchemaVersion
		s.changes = nextChanges
	}

	if _, hasAuth := staged[authConfigFileName]; hasAuth {
		var nextAuth AuthConfig
		if err := readJSONIfExists(s.authPath, &nextAuth); err == nil {
			if nextAuth.Sessions == nil {
				nextAuth.Sessions = make(map[string]Session)
			}
			s.auth = nextAuth
		}
	}

	activeFields := s.listActiveFieldsLocked()
	for i := range s.db.Records {
		s.recomputeFormulasLocked(&s.db.Records[i], activeFields)
	}
	return nil
}
