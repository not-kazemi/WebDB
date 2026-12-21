package store

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBlankInitializationAndAuthLifecycle(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}

	if st.IsInitialized() {
		t.Fatal("expected new store to be uninitialized")
	}
	if len(st.ListActiveFields()) != 0 || len(st.ListRecords()) != 0 || st.TrashCount() != 0 {
		t.Fatal("expected new store to start completely blank")
	}

	if _, err := st.SetupPasscode("   ", "titkos123", "192.168.1.1"); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected empty app name validation error, got %v", err)
	}

	tok1, err := st.SetupPasscode("Kovács Műhely", "titkos123", "192.168.1.1")
	if err != nil {
		t.Fatalf("SetupPasscode failed: %v", err)
	}
	if st.AppName() != "Kovács Műhely" {
		t.Fatalf("expected app name 'Kovács Műhely', got %q", st.AppName())
	}
	if _, ok := st.ValidateSession(tok1); !ok {
		t.Fatal("expected initial session to be valid")
	}

	if _, err := st.SetupPasscode("Másik", "masik456", "192.168.1.2"); !errors.Is(err, ErrAlreadyInitialized) {
		t.Fatalf("expected ErrAlreadyInitialized, got %v", err)
	}

	if _, err := st.UpdateAppName(""); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected empty rename validation error, got %v", err)
	}
	updatedName, err := st.UpdateAppName("  Kovács Műhely 2026  ")
	if err != nil || updatedName != "Kovács Műhely 2026" || st.AppName() != "Kovács Műhely 2026" {
		t.Fatalf("UpdateAppName failed: updated=%q current=%q err=%v", updatedName, st.AppName(), err)
	}

	tok2, err := st.Login("titkos123", "100.64.0.10")
	if err != nil {
		t.Fatalf("Login failed: %v", err)
	}
	if st.ActiveSessionCount() != 2 {
		t.Fatalf("expected 2 active sessions, got %d", st.ActiveSessionCount())
	}

	if err := st.ChangePasscode("rossz", "ujjelszo1"); !errors.Is(err, ErrInvalidPasscode) {
		t.Fatalf("expected ErrInvalidPasscode, got %v", err)
	}

	if err := st.ChangePasscode("titkos123", "ujjelszo1"); err != nil {
		t.Fatalf("ChangePasscode failed: %v", err)
	}
	if _, ok := st.ValidateSession(tok1); ok {
		t.Fatal("tok1 must be invalidated after passcode change")
	}
	if _, ok := st.ValidateSession(tok2); ok {
		t.Fatal("tok2 must be invalidated after passcode change")
	}
	if st.ActiveSessionCount() != 0 {
		t.Fatalf("expected 0 active sessions, got %d", st.ActiveSessionCount())
	}

	if _, err := st.Login("titkos123", "192.168.1.1"); !errors.Is(err, ErrInvalidPasscode) {
		t.Fatalf("old passcode must fail, got %v", err)
	}
	tok3, err := st.Login("ujjelszo1", "192.168.1.1")
	if err != nil {
		t.Fatalf("new passcode login failed: %v", err)
	}

	// Reload from disk and verify persistence.
	reloaded, err := Open(dir)
	if err != nil {
		t.Fatalf("reload Open failed: %v", err)
	}
	if !reloaded.IsInitialized() {
		t.Fatal("reloaded store should be initialized")
	}
	if reloaded.AppName() != "Kovács Műhely 2026" {
		t.Fatalf("expected reloaded app name 'Kovács Műhely 2026', got %q", reloaded.AppName())
	}
	if _, ok := reloaded.ValidateSession(tok3); !ok {
		t.Fatal("tok3 should survive reload")
	}
}

func TestDynamicFieldsRecordsSoftDeleteAndRestore(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}

	// Create all 6 field types.
	fName, err := st.CreateField("Munka neve", FieldText, true, nil)
	if err != nil {
		t.Fatalf("CreateField text failed: %v", err)
	}
	if _, err := st.CreateField("munka neve", FieldText, false, nil); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected duplicate field name validation error, got %v", err)
	}
	fNotes, err := st.CreateField("Megjegyzés", FieldTextarea, false, nil)
	if err != nil {
		t.Fatalf("CreateField textarea failed: %v", err)
	}
	fQty, err := st.CreateField("Mennyiség", FieldNumber, false, nil)
	if err != nil {
		t.Fatalf("CreateField number failed: %v", err)
	}
	fDate, err := st.CreateField("Határidő", FieldDate, false, nil)
	if err != nil {
		t.Fatalf("CreateField date failed: %v", err)
	}
	fStatus, err := st.CreateField("Állapot", FieldSelect, false, []string{"Folyamatban", "Kész", "Folyamatban"})
	if err != nil {
		t.Fatalf("CreateField select failed: %v", err)
	}
	if len(fStatus.Options) != 2 {
		t.Fatalf("expected deduplicated select options len 2, got %v", fStatus.Options)
	}
	if _, err := st.CreateField("Üres lista", FieldSelect, false, nil); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected empty select options validation error, got %v", err)
	}
	fDone, err := st.CreateField("Elvégezve", FieldBoolean, false, nil)
	if err != nil {
		t.Fatalf("CreateField boolean failed: %v", err)
	}

	// Validation on records.
	if _, err := st.CreateRecord(map[string]any{}); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected required field error, got %v", err)
	}
	if _, err := st.CreateRecord(map[string]any{fName.ID: "Teszt", fQty.ID: "nem-szam"}); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected invalid number error, got %v", err)
	}

	// Create record with Hungarian decimal comma string.
	rec, err := st.CreateRecord(map[string]any{
		fName.ID:   "Árvíztűrő alkatrész",
		fNotes.ID:  "Sürgős szállítás",
		fQty.ID:    "12,5",
		fDate.ID:   "2026-12-30",
		fStatus.ID: "Folyamatban",
		fDone.ID:   false,
	})
	if err != nil {
		t.Fatalf("CreateRecord failed: %v", err)
	}
	if rec.Values[fQty.ID] != float64(12.5) {
		t.Fatalf("expected normalized number 12.5, got %#v", rec.Values[fQty.ID])
	}

	// Rename field and reorder — existing record value must remain intact under immutable Field.ID.
	renamed, err := st.UpdateField(fName.ID, "Megrendelés neve", FieldText, true, nil)
	if err != nil {
		t.Fatalf("UpdateField failed: %v", err)
	}
	if renamed.ID != fName.ID {
		t.Fatal("Field.ID must stay immutable on rename")
	}
	if err := st.ReorderFields([]string{fQty.ID, fName.ID}); err != nil {
		t.Fatalf("ReorderFields failed: %v", err)
	}
	ordered := st.ListActiveFields()
	if ordered[0].ID != fQty.ID || ordered[1].ID != fName.ID {
		t.Fatalf("unexpected field order: %v, %v", ordered[0].ID, ordered[1].ID)
	}

	// Soft-delete record and verify separate backup file + append-only JSONL journal + FieldSnapshot.
	deleted, err := st.SoftDeleteRecord(rec.ID)
	if err != nil {
		t.Fatalf("SoftDeleteRecord failed: %v", err)
	}
	if deleted.FieldSnapshot[fName.ID].Name != "Megrendelés neve" {
		t.Fatalf("expected renamed field name in snapshot, got %q", deleted.FieldSnapshot[fName.ID].Name)
	}
	if len(st.ListRecords()) != 0 || st.TrashCount() != 1 {
		t.Fatalf("expected 0 active / 1 trash, got %d / %d", len(st.ListRecords()), st.TrashCount())
	}

	// Verify backup files exist on disk and contain Hungarian text unescaped.
	trashBytes, err := os.ReadFile(filepath.Join(dir, backupDirName, trashFileName))
	if err != nil {
		t.Fatalf("failed reading trash backup file: %v", err)
	}
	if !strings.Contains(string(trashBytes), "Árvíztűrő alkatrész") {
		t.Fatal("backup JSON must contain the soft-deleted record data")
	}
	journalBytes, err := os.ReadFile(filepath.Join(dir, backupDirName, journalFileName))
	if err != nil {
		t.Fatalf("failed reading deletion journal: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(string(journalBytes)), "\n")
	if len(lines) != 1 {
		t.Fatalf("expected 1 journal line, got %d", len(lines))
	}
	var journalItem DeletedRecord
	if err := json.Unmarshal([]byte(lines[0]), &journalItem); err != nil {
		t.Fatalf("journal line is invalid JSON: %v", err)
	}

	// Archive a field and restore the record — historical value + archived metadata stay safe.
	if err := st.ArchiveField(fNotes.ID); err != nil {
		t.Fatalf("ArchiveField failed: %v", err)
	}
	restored, err := st.RestoreRecord(rec.ID)
	if err != nil {
		t.Fatalf("RestoreRecord failed: %v", err)
	}
	if restored.Values[fName.ID] != "Árvíztűrő alkatrész" || restored.Values[fNotes.ID] != "Sürgős szállítás" {
		t.Fatalf("unexpected restored values: %#v", restored.Values)
	}
	if len(st.ListRecords()) != 1 || st.TrashCount() != 0 {
		t.Fatalf("expected 1 active / 0 trash after restore, got %d / %d", len(st.ListRecords()), st.TrashCount())
	}

	// Journal must remain untouched even after restore.
	journalAfter, err := os.ReadFile(filepath.Join(dir, backupDirName, journalFileName))
	if err != nil || len(strings.Split(strings.TrimSpace(string(journalAfter)), "\n")) != 1 {
		t.Fatal("deletion journal must preserve permanent history after restore")
	}
}
