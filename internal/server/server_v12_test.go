package server

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"webdb/internal/config"
	"webdb/internal/logging"
	"webdb/internal/realtime"
	"webdb/internal/store"
)

func newTestServerV12(t *testing.T) (*Server, *store.Store, string) {
	t.Helper()
	dir := t.TempDir()
	st, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	lg, err := logging.New(filepath.Join(dir, "logs"), 30, 10, true)
	if err != nil {
		t.Fatal(err)
	}
	webFS := fstest.MapFS{
		"index.html": &fstest.MapFile{Data: []byte("<!doctype html>")},
	}
	srv := NewServer(Options{
		Store:         st,
		Broker:        realtime.NewBroker(),
		WebFS:         webFS,
		Port:          8085,
		RequestedPort: 8080,
		DataDir:       dir,
		ConfigPath:    filepath.Join(dir, config.ConfigFileName),
		InstanceID:    "inst_test",
		Logger:        lg,
		HealthReport:  store.CheckJSONHealth(dir, false),
	})
	return srv, st, dir
}

func doJSONReq(t *testing.T, h http.Handler, method, path string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatal(err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (Windows NT 10.0) Chrome/126.0")
	if cookie != nil {
		req.AddCookie(cookie)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func sessionCookieFrom(res *httptest.ResponseRecorder) *http.Cookie {
	for _, c := range res.Result().Cookies() {
		if c.Name == "webdb_session" {
			return c
		}
	}
	return nil
}

func TestServerV12EndpointsAndReadOnlyRole(t *testing.T) {
	srv, _, _ := newTestServerV12(t)
	h := srv.Handler()

	// 1. Public ping & auth status with port conflict info.
	pingRec := doJSONReq(t, h, http.MethodGet, "/api/ping", nil, nil)
	if pingRec.Code != http.StatusOK || !strings.Contains(pingRec.Body.String(), `"inst_test"`) {
		t.Fatalf("unexpected /api/ping: %d %s", pingRec.Code, pingRec.Body.String())
	}
	statusRec := doJSONReq(t, h, http.MethodGet, "/api/auth/status", nil, nil)
	if statusRec.Code != http.StatusOK || !strings.Contains(statusRec.Body.String(), `"portConflict":true`) {
		t.Fatalf("unexpected /api/auth/status: %d %s", statusRec.Code, statusRec.Body.String())
	}

	// 2. Setup with editor + read-only viewer.
	setupRec := doJSONReq(t, h, http.MethodPost, "/api/auth/setup", map[string]any{
		"appName":        "Közös DB",
		"party1Name":     "1. fél",
		"party1Passcode": "elso1234",
		"party2Enabled":  true,
		"party2Name":     "2. fél",
		"party2Passcode": "masodik5678",
		"party3Enabled":  true,
		"party3Name":     "Külső megtekintő",
		"party3Passcode": "nezo9999",
		"preventSleep":   true,
	}, nil)
	if setupRec.Code != http.StatusCreated {
		t.Fatalf("setup failed: %d %s", setupRec.Code, setupRec.Body.String())
	}
	editorCookie := sessionCookieFrom(setupRec)
	if editorCookie == nil {
		t.Fatal("missing editor session cookie")
	}

	// Login as read-only viewer.
	loginRO := doJSONReq(t, h, http.MethodPost, "/api/auth/login", map[string]any{"passcode": "nezo9999"}, nil)
	if loginRO.Code != http.StatusOK {
		t.Fatalf("readonly login failed: %d %s", loginRO.Code, loginRO.Body.String())
	}
	roCookie := sessionCookieFrom(loginRO)

	// Readonly must be blocked on mutations (403) but allowed on reads (200).
	if r := doJSONReq(t, h, http.MethodGet, "/api/data", nil, roCookie); r.Code != http.StatusOK {
		t.Fatalf("readonly GET /api/data failed: %d", r.Code)
	}
	if r := doJSONReq(t, h, http.MethodPost, "/api/fields", map[string]any{"name": "Tiltható", "type": "text"}, roCookie); r.Code != http.StatusForbidden {
		t.Fatalf("readonly POST /api/fields expected 403, got %d %s", r.Code, r.Body.String())
	}

	// 3. Create fields (text, number with suffix, select, formula).
	fName := doJSONReq(t, h, http.MethodPost, "/api/fields", map[string]any{"name": "Tétel", "type": "text", "required": true}, editorCookie)
	fQty := doJSONReq(t, h, http.MethodPost, "/api/fields", map[string]any{"name": "Mennyiség", "type": "number", "suffix": "db"}, editorCookie)
	fPrice := doJSONReq(t, h, http.MethodPost, "/api/fields", map[string]any{"name": "Egységár", "type": "number", "suffix": "Ft"}, editorCookie)
	fStatus := doJSONReq(t, h, http.MethodPost, "/api/fields", map[string]any{"name": "Állapot", "type": "select", "options": []string{"Új", "Kész"}}, editorCookie)
	fTotal := doJSONReq(t, h, http.MethodPost, "/api/fields", map[string]any{"name": "Végső Ár", "type": "formula", "formula": "mennyiseg * egysegar", "suffix": "Ft"}, editorCookie)
	for _, r := range []*httptest.ResponseRecorder{fName, fQty, fPrice, fStatus, fTotal} {
		if r.Code != http.StatusCreated {
			t.Fatalf("field creation failed: %d %s", r.Code, r.Body.String())
		}
	}
	extractID := func(r *httptest.ResponseRecorder, key string) string {
		var m map[string]map[string]any
		_ = json.Unmarshal(r.Body.Bytes(), &m)
		return m[key]["id"].(string)
	}
	nameID := extractID(fName, "field")
	qtyID := extractID(fQty, "field")
	priceID := extractID(fPrice, "field")
	statusID := extractID(fStatus, "field")
	totalID := extractID(fTotal, "field")

	// 4. Bulk create & check formula computation.
	bulkRec := doJSONReq(t, h, http.MethodPost, "/api/records/bulk-create", map[string]any{
		"items": []map[string]any{
			{nameID: "Csavar", qtyID: 10, priceID: 25, statusID: "Új"},
			{nameID: "Anya", qtyID: "=2+3", priceID: 40, statusID: "Új"},
		},
	}, editorCookie)
	if bulkRec.Code != http.StatusCreated {
		t.Fatalf("bulk-create failed: %d %s", bulkRec.Code, bulkRec.Body.String())
	}
	var bulkResp struct {
		Records []store.Record `json:"records"`
	}
	_ = json.Unmarshal(bulkRec.Body.Bytes(), &bulkResp)
	if len(bulkResp.Records) != 2 || bulkResp.Records[0].Values[totalID] != float64(250) || bulkResp.Records[1].Values[totalID] != float64(200) {
		t.Fatalf("unexpected bulk formula results: %+v", bulkResp.Records)
	}

	rec1ID := bulkResp.Records[0].ID
	rec2ID := bulkResp.Records[1].ID

	// 5. Export XLSX & CSV (sep=;).
	xlsxRec := doJSONReq(t, h, http.MethodGet, "/api/export.xlsx", nil, roCookie)
	if xlsxRec.Code != http.StatusOK || !strings.Contains(xlsxRec.Header().Get("Content-Type"), "spreadsheetml.sheet") {
		t.Fatalf("export.xlsx failed: %d %s", xlsxRec.Code, xlsxRec.Header().Get("Content-Type"))
	}
	if _, err := zip.NewReader(bytes.NewReader(xlsxRec.Body.Bytes()), int64(xlsxRec.Body.Len())); err != nil {
		t.Fatalf("export.xlsx invalid zip: %v", err)
	}
	csvRec := doJSONReq(t, h, http.MethodGet, "/api/export.csv", nil, roCookie)
	if csvRec.Code != http.StatusOK || !strings.Contains(csvRec.Body.String(), "sep=;") {
		t.Fatalf("export.csv missing sep=;: %d %q", csvRec.Code, csvRec.Body.String())
	}

	// 6. Bulk duplicate, update, reorder, ignore-duplicates, update diff & revert.
	if r := doJSONReq(t, h, http.MethodPost, "/api/records/bulk-duplicate", map[string]any{"ids": []string{rec1ID}}, editorCookie); r.Code != http.StatusCreated {
		t.Fatalf("bulk-duplicate failed: %d", r.Code)
	}
	if r := doJSONReq(t, h, http.MethodPost, "/api/records/bulk-update", map[string]any{"ids": []string{rec1ID, rec2ID}, "patchValues": map[string]any{statusID: "Kész"}}, editorCookie); r.Code != http.StatusOK {
		t.Fatalf("bulk-update failed: %d", r.Code)
	}
	if r := doJSONReq(t, h, http.MethodPost, "/api/records/reorder", map[string]any{"fieldId": statusID, "columnValue": "Kész", "orderedIds": []string{rec2ID, rec1ID}}, editorCookie); r.Code != http.StatusOK {
		t.Fatalf("reorder failed: %d", r.Code)
	}
	if r := doJSONReq(t, h, http.MethodPut, "/api/records/"+rec1ID+"/ignore-duplicates", map[string]any{"ignoredDuplicates": []string{rec2ID}}, editorCookie); r.Code != http.StatusOK {
		t.Fatalf("ignore-duplicates failed: %d", r.Code)
	}

	trashRec := doJSONReq(t, h, http.MethodGet, "/api/trash", nil, editorCookie)
	var trashResp struct {
		Changes []store.ChangeEntry `json:"changes"`
	}
	_ = json.Unmarshal(trashRec.Body.Bytes(), &trashResp)
	if len(trashResp.Changes) == 0 {
		t.Fatal("expected field-level change diffs in /api/trash")
	}
	if r := doJSONReq(t, h, http.MethodPost, "/api/trash/changes/"+trashResp.Changes[0].ID+"/revert", nil, editorCookie); r.Code != http.StatusOK {
		t.Fatalf("revert change failed: %d %s", r.Code, r.Body.String())
	}

	// 7. 3-step EmptyTrash guard.
	if r := doJSONReq(t, h, http.MethodDelete, "/api/trash", map[string]any{"confirmStep": 2, "confirmPhrase": "WRONG"}, editorCookie); r.Code != http.StatusBadRequest {
		t.Fatalf("empty trash should reject incomplete confirmation, got %d", r.Code)
	}
	if r := doJSONReq(t, h, http.MethodDelete, "/api/trash", map[string]any{"confirmStep": 3, "confirmPhrase": "LOMTÁR VÉGLEGES TÖRLÉSE"}, editorCookie); r.Code != http.StatusOK {
		t.Fatalf("empty trash failed: %d %s", r.Code, r.Body.String())
	}

	// 8. Saved filters, presence editing, logs, client logs, health, config, support bundle.
	if r := doJSONReq(t, h, http.MethodPost, "/api/saved-filters", map[string]any{"name": "Saját", "query": "Csavar", "creatorFilter": "mine"}, editorCookie); r.Code != http.StatusCreated {
		t.Fatalf("saved filter create failed: %d", r.Code)
	}
	if r := doJSONReq(t, h, http.MethodPost, "/api/presence/editing", map[string]any{"active": true, "targetType": "record", "targetId": rec1ID, "targetLabel": "Csavar"}, editorCookie); r.Code != http.StatusOK || !strings.Contains(r.Body.String(), "Csavar") {
		t.Fatalf("presence editing failed: %d %s", r.Code, r.Body.String())
	}
	if r := doJSONReq(t, h, http.MethodPost, "/api/logs/client", map[string]any{"level": "error", "message": "Teszt kliens hiba"}, editorCookie); r.Code != http.StatusOK {
		t.Fatalf("client log failed: %d", r.Code)
	}
	if r := doJSONReq(t, h, http.MethodGet, "/api/logs?level=error", nil, editorCookie); r.Code != http.StatusOK || !strings.Contains(r.Body.String(), "Teszt kliens hiba") {
		t.Fatalf("get logs failed: %d %s", r.Code, r.Body.String())
	}
	if r := doJSONReq(t, h, http.MethodGet, "/api/system/health", nil, editorCookie); r.Code != http.StatusOK || !strings.Contains(r.Body.String(), `"diskTotalBytes"`) {
		t.Fatalf("system health failed: %d %s", r.Code, r.Body.String())
	}
	if r := doJSONReq(t, h, http.MethodGet, "/api/system/support-bundle.zip", nil, editorCookie); r.Code != http.StatusOK {
		t.Fatalf("support bundle failed: %d", r.Code)
	} else {
		zr, err := zip.NewReader(bytes.NewReader(r.Body.Bytes()), int64(r.Body.Len()))
		if err != nil {
			t.Fatalf("invalid support bundle zip: %v", err)
		}
		for _, f := range zr.File {
			if strings.Contains(f.Name, "beallitasok") {
				t.Fatalf("support bundle must never contain auth config: %s", f.Name)
			}
		}
	}

	// 9. Snapshots CRUD & preview.
	snapCreate := doJSONReq(t, h, http.MethodPost, "/api/snapshots", nil, editorCookie)
	if snapCreate.Code != http.StatusCreated {
		t.Fatalf("snapshot create failed: %d %s", snapCreate.Code, snapCreate.Body.String())
	}
	var snapResp struct {
		Snapshot store.SnapshotMeta `json:"snapshot"`
	}
	_ = json.Unmarshal(snapCreate.Body.Bytes(), &snapResp)
	prevReq := httptest.NewRequest(http.MethodPost, "/api/snapshots/"+snapResp.Snapshot.Name+"/preview/table", strings.NewReader("<svg></svg>"))
	prevReq.Header.Set("Content-Type", "image/svg+xml")
	prevReq.AddCookie(editorCookie)
	prevRec := httptest.NewRecorder()
	h.ServeHTTP(prevRec, prevReq)
	if prevRec.Code != http.StatusOK {
		t.Fatalf("save preview failed: %d %s", prevRec.Code, prevRec.Body.String())
	}
	getPrev := doJSONReq(t, h, http.MethodGet, "/api/snapshots/"+snapResp.Snapshot.Name+"/preview/table", nil, roCookie)
	if getPrev.Code != http.StatusOK || getPrev.Body.String() != "<svg></svg>" {
		t.Fatalf("get preview failed: %d %s", getPrev.Code, getPrev.Body.String())
	}

	// 10. Backup JSON & import JSON + migration ZIP.
	bkp := doJSONReq(t, h, http.MethodGet, "/api/backup.json", nil, editorCookie)
	imp := doJSONReq(t, h, http.MethodPost, "/api/import/json?mode=merge", map[string]any{"mode": "merge", "data": json.RawMessage(bkp.Body.Bytes())}, editorCookie)
	if imp.Code != http.StatusOK {
		t.Fatalf("import json failed: %d %s", imp.Code, imp.Body.String())
	}
	migExp := doJSONReq(t, h, http.MethodGet, "/api/migration/export?includeAuth=0", nil, editorCookie)
	if migExp.Code != http.StatusOK {
		t.Fatalf("migration export failed: %d", migExp.Code)
	}
	migReq := httptest.NewRequest(http.MethodPost, "/api/migration/import", bytes.NewReader(migExp.Body.Bytes()))
	migReq.AddCookie(editorCookie)
	migRec := httptest.NewRecorder()
	h.ServeHTTP(migRec, migReq)
	if migRec.Code != http.StatusOK {
		t.Fatalf("migration import failed: %d %s", migRec.Code, migRec.Body.String())
	}

	// 11. Draining mode rejects new writes with HTTP 503.
	srv.StartDraining()
	drainRec := doJSONReq(t, h, http.MethodPost, "/api/records", map[string]any{"values": map[string]any{nameID: "X"}}, editorCookie)
	if drainRec.Code != http.StatusServiceUnavailable {
		t.Fatalf("draining POST expected 503, got %d %s", drainRec.Code, drainRec.Body.String())
	}
	if _, err := io.ReadAll(drainRec.Body); err != nil {
		t.Fatal(err)
	}
}
