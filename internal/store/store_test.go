package store

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"webdb/internal/auth"
)

func TestLegacySinglePasscodeMigration(t *testing.T) {
	dir := t.TempDir()
	hashHex, saltHex, iter, err := auth.HashPasscode("regi1234")
	if err != nil {
		t.Fatalf("HashPasscode failed: %v", err)
	}
	legacyCfg := map[string]any{
		"appName":      "Korábbi Adatbázis",
		"passcodeHash": hashHex,
		"passcodeSalt": saltHex,
		"iterations":   iter,
		"authVersion":  2,
		"sessions":     map[string]any{},
	}
	b, _ := json.MarshalIndent(legacyCfg, "", "  ")
	if err := os.WriteFile(filepath.Join(dir, authConfigFileName), b, 0o600); err != nil {
		t.Fatalf("write legacy config failed: %v", err)
	}

	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open legacy config failed: %v", err)
	}
	if !st.IsInitialized() || st.AppName() != "Korábbi Adatbázis" {
		t.Fatalf("expected migrated store initialized, appName=%q", st.AppName())
	}
	parties := st.ListParties()
	if len(parties) != 1 || parties[0].ID != Party1ID || parties[0].Name != "1. fél" {
		t.Fatalf("unexpected migrated parties: %#v", parties)
	}

	tok, party, err := st.Login("regi1234", "192.168.1.5")
	if err != nil || party.Name != "1. fél" {
		t.Fatalf("legacy login failed: party=%#v err=%v", party, err)
	}
	if _, ok := st.ValidateSession(tok); !ok {
		t.Fatal("migrated login session should be valid")
	}
}

func TestTwoPartyAuthLifecycleAndReset(t *testing.T) {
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

	// Reject blank app name
	if _, _, err := st.SetupPasscode(SetupInput{AppName: "   ", Party1Passcode: "elso1234"}, "127.0.0.1"); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected empty app name error, got %v", err)
	}
	// Reject identical party names
	if _, _, err := st.SetupPasscode(SetupInput{
		AppName:        "Közös nyilvántartás",
		Party1Name:     "Fél",
		Party1Passcode: "elso1234",
		Party2Enabled:  true,
		Party2Name:     "fél",
		Party2Passcode: "masodik5678",
	}, "127.0.0.1"); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected duplicate party name error, got %v", err)
	}
	// Reject identical passcodes between parties
	if _, _, err := st.SetupPasscode(SetupInput{
		AppName:        "Közös nyilvántartás",
		Party1Name:     "1. fél",
		Party1Passcode: "azonos1234",
		Party2Enabled:  true,
		Party2Name:     "2. fél",
		Party2Passcode: "azonos1234",
	}, "127.0.0.1"); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected duplicate passcode error, got %v", err)
	}

	tok1, p1, err := st.SetupPasscode(SetupInput{
		AppName:        "Közös nyilvántartás",
		Party1Name:     "1. fél",
		Party1Passcode: "elso1234",
		Party2Enabled:  true,
		Party2Name:     "2. fél",
		Party2Passcode: "masodik5678",
	}, "192.168.1.1")
	if err != nil {
		t.Fatalf("SetupPasscode failed: %v", err)
	}
	if p1.ID != Party1ID || p1.Name != "1. fél" {
		t.Fatalf("unexpected party1 info: %#v", p1)
	}
	if _, _, err := st.SetupPasscode(SetupInput{AppName: "Másik", Party1Passcode: "masik456"}, "192.168.1.2"); !errors.Is(err, ErrAlreadyInitialized) {
		t.Fatalf("expected ErrAlreadyInitialized, got %v", err)
	}

	tok2, p2, err := st.Login("masodik5678", "100.64.0.10")
	if err != nil || p2.ID != Party2ID || p2.Name != "2. fél" {
		t.Fatalf("party2 login failed: party=%#v err=%v", p2, err)
	}
	if st.ActiveSessionCount() != 2 {
		t.Fatalf("expected 2 active sessions, got %d", st.ActiveSessionCount())
	}

	// Rename-only UpdateParties must NOT kick sessions, and ValidateSession reflects new name live.
	passChanged, err := st.UpdateParties(Party1ID, UpdatePartiesInput{
		Party1Name:    "Első fél",
		Party2Enabled: true,
		Party2Name:    "Partner fél",
	})
	if err != nil || passChanged {
		t.Fatalf("rename-only UpdateParties failed: changed=%v err=%v", passChanged, err)
	}
	sess2, ok := st.ValidateSession(tok2)
	if !ok || sess2.PartyName != "Partner fél" {
		t.Fatalf("expected valid session with updated party name 'Partner fél', got ok=%v sess=%#v", ok, sess2)
	}

	// Prevent passcode collision when changing party2 to match party1's existing passcode.
	if _, err := st.UpdateParties(Party2ID, UpdatePartiesInput{
		CurrentPasscode:   "masodik5678",
		Party1Name:        "Első fél",
		Party2Enabled:     true,
		Party2Name:        "Partner fél",
		Party2NewPasscode: "elso1234",
	}); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected collision error, got %v", err)
	}

	// Wrong current passcode rejected.
	if _, err := st.UpdateParties(Party1ID, UpdatePartiesInput{
		CurrentPasscode:   "rossz",
		Party1Name:        "Első fél",
		Party1NewPasscode: "ujelso9999",
		Party2Enabled:     true,
		Party2Name:        "Partner fél",
	}); !errors.Is(err, ErrInvalidPasscode) {
		t.Fatalf("expected ErrInvalidPasscode, got %v", err)
	}

	// Valid passcode change invalidates BOTH sessions.
	passChanged, err = st.UpdateParties(Party1ID, UpdatePartiesInput{
		CurrentPasscode:   "elso1234",
		Party1Name:        "Első fél",
		Party1NewPasscode: "ujelso9999",
		Party2Enabled:     true,
		Party2Name:        "Partner fél",
	})
	if err != nil || !passChanged {
		t.Fatalf("passcode change failed: changed=%v err=%v", passChanged, err)
	}
	if _, ok := st.ValidateSession(tok1); ok {
		t.Fatal("tok1 must be invalidated")
	}
	if _, ok := st.ValidateSession(tok2); ok {
		t.Fatal("tok2 must be invalidated")
	}

	// UpdateAppName + reload + ResetPasscodes preserves AppName & database data.
	if _, err := st.UpdateAppName("Közös lista 2026"); err != nil {
		t.Fatalf("UpdateAppName failed: %v", err)
	}
	if _, err := st.CreateField("Tétel", FieldText, true, nil); err != nil {
		t.Fatalf("CreateField failed: %v", err)
	}
	if err := st.ResetPasscodes(); err != nil {
		t.Fatalf("ResetPasscodes failed: %v", err)
	}

	reloaded, err := Open(dir)
	if err != nil {
		t.Fatalf("reload Open failed: %v", err)
	}
	if reloaded.IsInitialized() {
		t.Fatal("reloaded store should be uninitialized after ResetPasscodes")
	}
	if reloaded.AppName() != "Közös lista 2026" {
		t.Fatalf("AppName must survive ResetPasscodes, got %q", reloaded.AppName())
	}
	if len(reloaded.ListActiveFields()) != 1 {
		t.Fatal("fields must survive ResetPasscodes")
	}
}

func TestDynamicFieldsRecordsAttributionConflictSoftDeleteAndDailyBackup(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}

	fName, err := st.CreateField("Tétel neve", FieldText, true, nil)
	if err != nil {
		t.Fatalf("CreateField text failed: %v", err)
	}
	if _, err := st.CreateField("tétel neve", FieldText, false, nil); !errors.Is(err, ErrValidation) {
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
	fDone, err := st.CreateField("Elvégezve", FieldBoolean, false, nil)
	if err != nil {
		t.Fatalf("CreateField boolean failed: %v", err)
	}

	rec, err := st.CreateRecord(map[string]any{
		fName.ID:   "Árvíztűrő tétel",
		fNotes.ID:  "Fontos megjegyzés",
		fQty.ID:    "12,5",
		fDate.ID:   "2026-12-30",
		fStatus.ID: "Folyamatban",
		fDone.ID:   false,
	}, "1. fél")
	if err != nil {
		t.Fatalf("CreateRecord failed: %v", err)
	}
	if rec.CreatedBy != "1. fél" || rec.UpdatedBy != "1. fél" {
		t.Fatalf("unexpected attribution on create: %#v", rec)
	}
	if rec.Values[fQty.ID] != float64(12.5) {
		t.Fatalf("expected normalized number 12.5, got %#v", rec.Values[fQty.ID])
	}

	// Optimistic concurrency conflict check.
	originalUpdatedAt := rec.UpdatedAt
	updatedRec, err := st.UpdateRecord(rec.ID, map[string]any{
		fName.ID:   "Árvíztűrő tétel (frissítve)",
		fNotes.ID:  "Fontos megjegyzés",
		fQty.ID:    float64(15),
		fDate.ID:   "2026-12-30",
		fStatus.ID: "Kész",
		fDone.ID:   true,
	}, "2. fél", &originalUpdatedAt)
	if err != nil {
		t.Fatalf("UpdateRecord failed: %v", err)
	}
	if updatedRec.CreatedBy != "1. fél" || updatedRec.UpdatedBy != "2. fél" {
		t.Fatalf("unexpected attribution on update: %#v", updatedRec)
	}

	if _, err := st.UpdateRecord(rec.ID, map[string]any{fName.ID: "Régi érték"}, "1. fél", &originalUpdatedAt); !errors.Is(err, ErrConflict) {
		t.Fatalf("expected ErrConflict for stale timestamp, got %v", err)
	}

	// Verify daily snapshot was created.
	todaySnap := filepath.Join(st.DailyBackupDir(), fmt.Sprintf("adatbazis_%s.json", time.Now().Format("2006-01-02")))
	if _, err := os.Stat(todaySnap); err != nil {
		t.Fatalf("expected daily snapshot %s to exist: %v", todaySnap, err)
	}

	// Soft-delete preserves CreatedBy/UpdatedBy and sets DeletedBy.
	deleted, err := st.SoftDeleteRecord(rec.ID, "2. fél")
	if err != nil {
		t.Fatalf("SoftDeleteRecord failed: %v", err)
	}
	if deleted.CreatedBy != "1. fél" || deleted.DeletedBy != "2. fél" {
		t.Fatalf("unexpected soft-delete attribution: %#v", deleted)
	}

	restored, err := st.RestoreRecord(rec.ID, "1. fél")
	if err != nil {
		t.Fatalf("RestoreRecord failed: %v", err)
	}
	if restored.CreatedBy != "1. fél" || restored.UpdatedBy != "1. fél" {
		t.Fatalf("unexpected restore attribution: %#v", restored)
	}

	// Verify journal remains intact.
	journalBytes, err := os.ReadFile(filepath.Join(dir, backupDirName, journalFileName))
	if err != nil || !strings.Contains(string(journalBytes), "Árvíztűrő tétel") {
		t.Fatal("journal must contain soft-deleted record even after restore")
	}
}

func TestPruneDailyBackups(t *testing.T) {
	dir := t.TempDir()
	for i := 1; i <= 35; i++ {
		name := fmt.Sprintf("adatbazis_2026-01-%02d.json", i)
		if err := os.WriteFile(filepath.Join(dir, name), []byte("{}"), 0o600); err != nil {
			t.Fatalf("write failed: %v", err)
		}
	}
	pruneDailyBackups(dir, 30)
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("ReadDir failed: %v", err)
	}
	if len(entries) != 30 {
		t.Fatalf("expected 30 retained snapshots, got %d", len(entries))
	}
	if entries[0].Name() != "adatbazis_2026-01-06.json" {
		t.Fatalf("expected oldest retained file to be 2026-01-06, got %s", entries[0].Name())
	}
}

func TestUpdateFieldOptionsMigrationAndFullBackup(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	if _, _, err := st.SetupPasscode(SetupInput{
		AppName:        "Közös folyamat",
		Party1Name:     "1. fél",
		Party1Passcode: "titok1234",
	}, "127.0.0.1"); err != nil {
		t.Fatalf("SetupPasscode failed: %v", err)
	}

	fTitle, _ := st.CreateField("Megnevezés", FieldText, true, nil)
	fStage, err := st.CreateField("Állapot", FieldSelect, false, []string{"Beérkezett", "Folyamatban", "Kész"})
	if err != nil {
		t.Fatalf("CreateField select failed: %v", err)
	}

	// Non-select field must fail UpdateFieldOptions
	if _, _, err := st.UpdateFieldOptions(fTitle.ID, []string{"A"}, nil, false); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected validation error for non-select field, got %v", err)
	}
	// Empty options list must fail
	if _, _, err := st.UpdateFieldOptions(fStage.ID, []string{}, nil, false); !errors.Is(err, ErrValidation) {
		t.Fatalf("expected validation error for empty options, got %v", err)
	}

	r1, _ := st.CreateRecord(map[string]any{fTitle.ID: "Első", fStage.ID: "Folyamatban"}, "1. fél")
	r2, _ := st.CreateRecord(map[string]any{fTitle.ID: "Második", fStage.ID: "Kész"}, "1. fél")

	// Rename "Folyamatban" -> "Folyamatban lévő" and add "Elküldve"
	updated, migrated, err := st.UpdateFieldOptions(
		fStage.ID,
		[]string{"Beérkezett", "Folyamatban lévő", "Kész", "Elküldve"},
		map[string]string{"Folyamatban": "Folyamatban lévő"},
		false,
	)
	if err != nil || migrated != 1 || len(updated.Options) != 4 {
		t.Fatalf("rename/add options failed: migrated=%d opts=%v err=%v", migrated, updated.Options, err)
	}
	got1, _ := st.GetRecord(r1.ID)
	if got1.Values[fStage.ID] != "Folyamatban lévő" {
		t.Fatalf("expected r1 migrated to 'Folyamatban lévő', got %#v", got1.Values[fStage.ID])
	}

	// Remove "Kész" with clearRemoved=true -> r2 value becomes "" without deleting r2
	_, migrated, err = st.UpdateFieldOptions(
		fStage.ID,
		[]string{"Beérkezett", "Folyamatban lévő", "Elküldve"},
		nil,
		true,
	)
	if err != nil || migrated != 1 {
		t.Fatalf("remove option failed: migrated=%d err=%v", migrated, err)
	}
	got2, ok := st.GetRecord(r2.ID)
	if !ok || got2.Values[fStage.ID] != "" {
		t.Fatalf("expected r2 still present with cleared stage, got ok=%v val=%#v", ok, got2.Values[fStage.ID])
	}

	// Soft-delete r2 and verify ExportFullBackup excludes credentials
	_, _ = st.SoftDeleteRecord(r2.ID, "1. fél")
	backup := st.ExportFullBackup()
	if backup["appName"] != "Közös folyamat" {
		t.Fatalf("unexpected backup appName: %#v", backup["appName"])
	}
	raw, _ := json.Marshal(backup)
	if strings.Contains(string(raw), "passcodeHash") || strings.Contains(string(raw), "sessions") {
		t.Fatal("ExportFullBackup must never include passcode hashes or sessions")
	}
}
