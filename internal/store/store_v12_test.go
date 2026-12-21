package store

import (
	"context"
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestStoreFormulasIndicatorsAndHighlights(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}

	qtyF, err := st.CreateFieldWithMeta(FieldInput{Name: "Mennyiség", Type: FieldNumber, Suffix: "db"})
	if err != nil {
		t.Fatalf("create qty field: %v", err)
	}
	priceF, err := st.CreateFieldWithMeta(FieldInput{
		Name:   "Egységár",
		Type:   FieldNumber,
		Prefix: "≈",
		Suffix: "Ft",
		HighlightRules: []HighlightRule{
			{Condition: "gt", Value: "1000", Color: "amber", Label: "Magas ár"},
		},
	})
	if err != nil {
		t.Fatalf("create price field: %v", err)
	}
	totalF, err := st.CreateFieldWithMeta(FieldInput{
		Name:    "Végső Ár",
		Type:    FieldFormula,
		Formula: "mennyiseg * egysegar",
		Suffix:  "Ft",
	})
	if err != nil {
		t.Fatalf("create formula field: %v", err)
	}

	// Verify inline '=' expression in number field + auto formula field evaluation.
	rec, err := st.CreateRecord(map[string]any{
		qtyF.ID:   "=2 + 3",
		priceF.ID: 500,
	}, "1. fél")
	if err != nil {
		t.Fatalf("CreateRecord failed: %v", err)
	}
	if rec.Values[qtyF.ID] != float64(5) {
		t.Fatalf("inline qty = %v, want 5", rec.Values[qtyF.ID])
	}
	if tot, ok := rec.Values[totalF.ID].(float64); !ok || math.Abs(tot-2500) > 1e-6 {
		t.Fatalf("formula total = %v, want 2500", rec.Values[totalF.ID])
	}

	// Adding chained formula recomputes existing records.
	grossF, err := st.CreateFieldWithMeta(FieldInput{
		Name:    "Bruttó",
		Type:    FieldFormula,
		Formula: "vegsoar * 1.27",
	})
	if err != nil {
		t.Fatalf("create chained formula: %v", err)
	}
	got, ok := st.GetRecord(rec.ID)
	if !ok {
		t.Fatal("record missing")
	}
	if g, ok := got.Values[grossF.ID].(float64); !ok || math.Abs(g-3175) > 1e-4 {
		t.Fatalf("chained gross = %v, want 3175", got.Values[grossF.ID])
	}
}

func TestStoreFieldDiffRevertAndEmptyTrash(t *testing.T) {
	st, err := Open(t.TempDir())
	if err != nil {
		t.Fatalf("Open failed: %v", err)
	}
	nameF, _ := st.CreateField("Név", FieldText, true, nil)
	qtyF, _ := st.CreateField("Mennyiség", FieldNumber, false, nil)

	rec, err := st.CreateRecord(map[string]any{nameF.ID: "Alma", qtyF.ID: 10}, "1. fél")
	if err != nil {
		t.Fatal(err)
	}

	// Update ONLY quantity.
	updated, err := st.UpdateRecord(rec.ID, map[string]any{nameF.ID: "Alma", qtyF.ID: 25}, "2. fél", nil)
	if err != nil {
		t.Fatal(err)
	}
	changes := st.ListChanges()
	if len(changes) != 1 {
		t.Fatalf("expected 1 change entry, got %d", len(changes))
	}
	if len(changes[0].Changes) != 1 || changes[0].Changes[0].FieldID != qtyF.ID {
		t.Fatalf("expected ONLY qty diff, got %+v", changes[0].Changes)
	}

	reverted, err := st.RevertChange(changes[0].ID, "1. fél")
	if err != nil {
		t.Fatalf("RevertChange failed: %v", err)
	}
	if reverted.Values[qtyF.ID] != float64(10) || reverted.Values[nameF.ID] != "Alma" {
		t.Fatalf("unexpected reverted record: %+v", reverted.Values)
	}

	// Soft-delete and empty trash.
	if _, err := st.SoftDeleteRecord(updated.ID, "1. fél"); err != nil {
		t.Fatal(err)
	}
	delCount, chgCount, err := st.EmptyTrash()
	if err != nil {
		t.Fatalf("EmptyTrash failed: %v", err)
	}
	if delCount != 1 || chgCount != 1 {
		t.Fatalf("EmptyTrash counts = (%d, %d), want (1, 1)", delCount, chgCount)
	}
	if st.TrashCount() != 0 || len(st.ListChanges()) != 0 {
		t.Fatal("expected trash and changes to be empty")
	}
}

func TestStoreBulkReorderReadOnlyFiltersAndMigration(t *testing.T) {
	dir := t.TempDir()
	st, err := Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	// Setup with optional read-only viewer (party3).
	_, p1, err := st.SetupPasscode(SetupInput{
		AppName:        "Teszt DB",
		Party1Name:     "1. fél",
		Party1Passcode: "elso1234",
		Party2Enabled:  true,
		Party2Name:     "2. fél",
		Party2Passcode: "masodik5678",
		Party3Enabled:  true,
		Party3Name:     "Külső megtekintő",
		Party3Passcode: "nezo9999",
	}, "127.0.0.1")
	if err != nil {
		t.Fatalf("SetupPasscode failed: %v", err)
	}
	if p1.Role != RoleEditor {
		t.Fatalf("expected editor role for party1, got %q", p1.Role)
	}

	tok3, p3, err := st.LoginWithDevice("nezo9999", "192.168.0.5", "Telefon", "iOS · Safari")
	if err != nil {
		t.Fatalf("LoginWithDevice readonly failed: %v", err)
	}
	if p3.Role != RoleReadOnly {
		t.Fatalf("expected readonly role for party3, got %q", p3.Role)
	}
	sess3, ok := st.ValidateSession(tok3)
	if !ok || sess3.Role != RoleReadOnly || sess3.DeviceCategory != "Telefon" {
		t.Fatalf("unexpected readonly session: ok=%v sess=%+v", ok, sess3)
	}
	st.TouchSessionActivity(tok3, "192.168.0.9", "PC", "Windows · Chrome")

	titleF, _ := st.CreateField("Cím", FieldText, true, nil)
	statusF, _ := st.CreateField("Állapot", FieldSelect, false, []string{"Új", "Kész"})

	// WIP limits
	if _, err := st.UpdateFieldWipLimits(statusF.ID, map[string]int{"Új": 2}); err != nil {
		t.Fatalf("UpdateFieldWipLimits failed: %v", err)
	}

	// Bulk create, duplicate, update, reorder.
	recs, err := st.BulkCreateRecords([]map[string]any{
		{titleF.ID: "A", statusF.ID: "Új"},
		{titleF.ID: "B", statusF.ID: "Új"},
	}, "1. fél", Party1ID)
	if err != nil || len(recs) != 2 {
		t.Fatalf("BulkCreateRecords failed: len=%d err=%v", len(recs), err)
	}
	dups, err := st.BulkDuplicateRecords([]string{recs[0].ID}, "1. fél", Party1ID)
	if err != nil || len(dups) != 1 {
		t.Fatalf("BulkDuplicateRecords failed: len=%d err=%v", len(dups), err)
	}
	if _, err := st.BulkUpdateRecords([]string{recs[0].ID, recs[1].ID}, map[string]any{statusF.ID: "Kész"}, "2. fél", Party2ID); err != nil {
		t.Fatalf("BulkUpdateRecords failed: %v", err)
	}
	if err := st.ReorderRecords(statusF.ID, "Kész", []string{dups[0].ID, recs[1].ID, recs[0].ID}, "1. fél"); err != nil {
		t.Fatalf("ReorderRecords failed: %v", err)
	}
	gotA, _ := st.GetRecord(recs[0].ID)
	gotD, _ := st.GetRecord(dups[0].ID)
	if gotD.BoardOrder >= gotA.BoardOrder {
		t.Fatalf("expected dup boardOrder < A boardOrder, got %v vs %v", gotD.BoardOrder, gotA.BoardOrder)
	}
	if gotD.Values[statusF.ID] != "Kész" {
		t.Fatalf("expected ReorderRecords to move card into Kész, got %v", gotD.Values[statusF.ID])
	}

	// Ignored duplicates.
	if _, err := st.UpdateRecordIgnoredDuplicates(recs[0].ID, []string{dups[0].ID}); err != nil {
		t.Fatalf("UpdateRecordIgnoredDuplicates failed: %v", err)
	}

	// Saved filters.
	sf, err := st.SaveFilter("Kész tételek", "status:Kész", "mine", "1. fél")
	if err != nil {
		t.Fatalf("SaveFilter failed: %v", err)
	}
	if len(st.ListSavedFilters()) != 1 {
		t.Fatalf("expected 1 saved filter")
	}
	if err := st.DeleteSavedFilter(sf.ID); err != nil {
		t.Fatalf("DeleteSavedFilter failed: %v", err)
	}

	// Snapshots CRUD & preview.
	st.SetSnapshotLimits(10, 50)
	meta, err := st.CreateManualSnapshot()
	if err != nil {
		t.Fatalf("CreateManualSnapshot failed: %v", err)
	}
	if err := st.SaveSnapshotPreview(meta.Name, "table", "image/svg+xml", []byte("<svg></svg>")); err != nil {
		t.Fatalf("SaveSnapshotPreview failed: %v", err)
	}
	prevBytes, mime, err := st.GetSnapshotPreview(meta.Name, "table")
	if err != nil || mime != "image/svg+xml" || string(prevBytes) != "<svg></svg>" {
		t.Fatalf("GetSnapshotPreview failed: mime=%q err=%v", mime, err)
	}
	sum := st.ListSnapshots()
	if sum.Count == 0 || !sum.Snapshots[0].HasTablePreview {
		t.Fatalf("unexpected snapshot summary: %+v", sum)
	}

	// JSON Export & Import (merge & replace).
	exported := st.ExportFullBackup()
	rawJSON, _ := json.Marshal(exported)
	res, err := st.ImportJSON(rawJSON, "merge", "1. fél")
	if err != nil || res.RecordsMerged == 0 {
		t.Fatalf("ImportJSON merge failed: res=%+v err=%v", res, err)
	}

	// Migration ZIP export & import into fresh store.
	zipData, err := st.ExportMigrationZip(true, false, "")
	if err != nil {
		t.Fatalf("ExportMigrationZip failed: %v", err)
	}
	st2, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if err := st2.ImportMigrationZip(zipData); err != nil {
		t.Fatalf("ImportMigrationZip failed: %v", err)
	}
	if len(st2.ListRecords()) != len(st.ListRecords()) {
		t.Fatalf("migrated records mismatch: %d vs %d", len(st2.ListRecords()), len(st.ListRecords()))
	}

	// CheckJSONHealth & auto-repair of corrupt adatbazis.json.
	corruptPath := filepath.Join(dir, activeDBFileName)
	if err := os.WriteFile(corruptPath, []byte("{bad json"), 0o600); err != nil {
		t.Fatal(err)
	}
	report := CheckJSONHealth(dir, true)
	if !report.AllHealthy {
		t.Fatalf("expected auto-repaired health report to be healthy, got %+v", report)
	}
	repaired := false
	for _, fh := range report.Files {
		if fh.Name == activeDBFileName && fh.Repaired {
			repaired = true
		}
	}
	if !repaired {
		t.Fatalf("expected %s to be marked Repaired", activeDBFileName)
	}

	// Soft-exit op tracking.
	st.BeginOp()
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
	defer cancel()
	if err := st.WaitOpsDone(ctx); err == nil {
		t.Fatal("expected WaitOpsDone timeout while op active")
	}
	st.EndOp()
	if err := st.WaitOpsDone(context.Background()); err != nil {
		t.Fatalf("WaitOpsDone failed after EndOp: %v", err)
	}
}
