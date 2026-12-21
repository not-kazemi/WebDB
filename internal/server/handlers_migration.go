package server

import (
	"bytes"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"webdb/internal/store"
	"webdb/internal/xlsx"
)

func neutralizeCSVCell(s string, isNumber bool) string {
	if s == "" || isNumber {
		return s
	}
	switch s[0] {
	case '=', '+', '@', '\t', '\r', '-':
		return "'" + s
	default:
		return s
	}
}

func formatAffixedString(f store.Field, s string) string {
	if s == "" {
		return ""
	}
	out := s
	if f.Prefix != "" {
		out = f.Prefix + " " + out
	}
	if f.Suffix != "" {
		out = out + " " + f.Suffix
	}
	return out
}

func extractNumber(raw any) (float64, bool) {
	switch v := raw.(type) {
	case float64:
		return v, true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	case json.Number:
		n, err := v.Float64()
		return n, err == nil
	default:
		return 0, false
	}
}

func formatCSVValue(f store.Field, raw any) string {
	if raw == nil {
		if f.Type == store.FieldBoolean {
			return "Nem"
		}
		return ""
	}
	switch f.Type {
	case store.FieldBoolean:
		if b, ok := raw.(bool); ok && b {
			return "Igen"
		}
		return "Nem"
	case store.FieldNumber, store.FieldFormula:
		num, ok := extractNumber(raw)
		if !ok {
			return neutralizeCSVCell(fmt.Sprint(raw), false)
		}
		formatted := strings.ReplaceAll(strconv.FormatFloat(num, 'f', -1, 64), ".", ",")
		return formatAffixedString(f, formatted)
	default:
		return neutralizeCSVCell(formatAffixedString(f, fmt.Sprint(raw)), false)
	}
}

func (s *Server) handleExportXLSX(w http.ResponseWriter, r *http.Request) {
	fields := s.store.ListActiveFields()
	records := s.store.ListRecords()

	cols := make([]xlsx.Column, 0, len(fields)+4)
	for _, f := range fields {
		header := f.Name
		if f.Type != store.FieldNumber && f.Type != store.FieldFormula {
			if f.Prefix != "" || f.Suffix != "" {
				unit := strings.TrimSpace(f.Prefix + " " + f.Suffix)
				header = fmt.Sprintf("%s (%s)", f.Name, unit)
			}
		}
		cols = append(cols, xlsx.Column{
			Header: header,
			Type:   string(f.Type),
			Prefix: f.Prefix,
			Suffix: f.Suffix,
		})
	}
	cols = append(cols,
		xlsx.Column{Header: "Létrehozta"},
		xlsx.Column{Header: "Létrehozás ideje"},
		xlsx.Column{Header: "Utoljára módosította"},
		xlsx.Column{Header: "Utolsó módosítás"},
	)

	rows := make([][]xlsx.Cell, 0, len(records))
	for _, rec := range records {
		row := make([]xlsx.Cell, 0, len(cols))
		for _, f := range fields {
			raw := rec.Values[f.ID]
			switch f.Type {
			case store.FieldBoolean:
				txt := "Nem"
				if b, ok := raw.(bool); ok && b {
					txt = "Igen"
				}
				row = append(row, xlsx.Cell{Display: txt})
			case store.FieldNumber, store.FieldFormula:
				if num, ok := extractNumber(raw); ok {
					row = append(row, xlsx.Cell{IsNumber: true, NumVal: num})
				} else {
					row = append(row, xlsx.Cell{Display: ""})
				}
			case store.FieldDate:
				txt := ""
				if sVal, ok := raw.(string); ok && strings.TrimSpace(sVal) != "" {
					if t, err := time.Parse("2006-01-02", strings.TrimSpace(sVal)); err == nil {
						txt = t.Format("2006. 01. 02.")
					} else {
						txt = sVal
					}
				}
				row = append(row, xlsx.Cell{Display: txt})
			default:
				txt := ""
				if raw != nil {
					txt = formatAffixedString(f, fmt.Sprint(raw))
				}
				row = append(row, xlsx.Cell{Display: txt})
			}
		}
		createdStr := ""
		if !rec.CreatedAt.IsZero() {
			createdStr = rec.CreatedAt.Local().Format("2006. 01. 02. 15:04")
		}
		updatedStr := ""
		if !rec.UpdatedAt.IsZero() {
			updatedStr = rec.UpdatedAt.Local().Format("2006. 01. 02. 15:04")
		}
		row = append(row,
			xlsx.Cell{Display: rec.CreatedBy},
			xlsx.Cell{Display: createdStr},
			xlsx.Cell{Display: rec.UpdatedBy},
			xlsx.Cell{Display: updatedStr},
		)
		rows = append(rows, row)
	}

	appName := s.store.AppName()
	if appName == "" {
		appName = "adatbazis"
	}
	workbookBytes, err := xlsx.BuildWorkbook(appName, cols, rows)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni az Excel (.xlsx) fájlt.")
		return
	}

	dateSuffix := time.Now().Format("2006-01-02")
	asciiName := fmt.Sprintf("%s_%s.xlsx", sanitizeFilenameASCII(appName), dateSuffix)
	utf8Name := fmt.Sprintf("%s_%s.xlsx", appName, dateSuffix)

	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q; filename*=UTF-8''%s", asciiName, url.PathEscape(utf8Name)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(workbookBytes)
}

func (s *Server) handleExportCSV(w http.ResponseWriter, r *http.Request) {
	fields := s.store.ListActiveFields()
	records := s.store.ListRecords()

	var buf bytes.Buffer
	// UTF-8 BOM + sep=; hint ensures Excel opens separate columns cleanly on all locales.
	buf.Write([]byte{0xEF, 0xBB, 0xBF})
	buf.WriteString("sep=;\r\n")

	writer := csv.NewWriter(&buf)
	writer.Comma = ';'
	writer.UseCRLF = true

	header := make([]string, 0, len(fields)+4)
	for _, f := range fields {
		header = append(header, neutralizeCSVCell(f.Name, false))
	}
	header = append(header, "Létrehozta", "Létrehozás ideje", "Utoljára módosította", "Utolsó módosítás")
	if err := writer.Write(header); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni az exportfájlt.")
		return
	}

	for _, rec := range records {
		row := make([]string, 0, len(fields)+4)
		for _, f := range fields {
			row = append(row, formatCSVValue(f, rec.Values[f.ID]))
		}
		createdStr := ""
		if !rec.CreatedAt.IsZero() {
			createdStr = rec.CreatedAt.Local().Format("2006-01-02 15:04")
		}
		updatedStr := ""
		if !rec.UpdatedAt.IsZero() {
			updatedStr = rec.UpdatedAt.Local().Format("2006-01-02 15:04")
		}
		row = append(
			row,
			neutralizeCSVCell(rec.CreatedBy, false),
			createdStr,
			neutralizeCSVCell(rec.UpdatedBy, false),
			updatedStr,
		)
		if err := writer.Write(row); err != nil {
			writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni az exportfájlt.")
			return
		}
	}
	writer.Flush()
	if err := writer.Error(); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni az exportfájlt.")
		return
	}

	appName := s.store.AppName()
	if appName == "" {
		appName = "adatbazis"
	}
	dateSuffix := time.Now().Format("2006-01-02")
	asciiName := fmt.Sprintf("%s_%s.csv", sanitizeFilenameASCII(appName), dateSuffix)
	utf8Name := fmt.Sprintf("%s_%s.csv", appName, dateSuffix)

	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q; filename*=UTF-8''%s", asciiName, url.PathEscape(utf8Name)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func (s *Server) handleBackupJSON(w http.ResponseWriter, r *http.Request) {
	payload := s.store.ExportFullBackup()
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	if err := enc.Encode(payload); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni a mentési fájlt.")
		return
	}

	appName := s.store.AppName()
	if appName == "" {
		appName = "adatbazis"
	}
	dateSuffix := time.Now().Format("2006-01-02")
	asciiName := fmt.Sprintf("%s_mentes_%s.json", sanitizeFilenameASCII(appName), dateSuffix)
	utf8Name := fmt.Sprintf("%s_mentes_%s.json", appName, dateSuffix)

	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q; filename*=UTF-8''%s", asciiName, url.PathEscape(utf8Name)))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func (s *Server) handleImportJSON(w http.ResponseWriter, r *http.Request) {
	raw, err := readAllLimit(w, r, maxImportJSONBytes)
	if err != nil {
		writeError(w, http.StatusBadRequest, "A feltöltött JSON fájl túl nagy vagy olvashatatlan (max 25 MB).")
		return
	}

	mode := strings.TrimSpace(r.URL.Query().Get("mode"))
	payload := raw

	// Support wrapped { mode, data } payload as well as raw backup JSON body.
	var envelope struct {
		Mode string          `json:"mode"`
		Data json.RawMessage `json:"data"`
	}
	if json.Unmarshal(raw, &envelope) == nil && len(envelope.Data) > 0 && string(envelope.Data) != "null" {
		if envelope.Mode != "" {
			mode = envelope.Mode
		}
		payload = envelope.Data
	}
	if mode == "" {
		mode = "merge"
	}

	sess := sessionFromContext(r)
	result, err := s.store.ImportJSON(payload, mode, sess.PartyName)
	if err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}

	s.logAudit(r, "warn", "import_json", "", "JSON adatimportálás végrehajtva", nil, map[string]any{
		"mode":          result.Mode,
		"fieldsAdded":   result.FieldsAdded,
		"recordsAdded":  result.RecordsAdded,
		"recordsMerged": result.RecordsMerged,
	})
	s.broker.Publish("fields_changed", map[string]any{"action": "import_json"})
	s.broker.Publish("data_changed", map[string]any{"action": "import_json"})
	writeJSON(w, http.StatusOK, map[string]any{"result": result})
}

func (s *Server) handleListSnapshots(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.store.ListSnapshots())
}

func (s *Server) handleCreateSnapshot(w http.ResponseWriter, r *http.Request) {
	meta, err := s.store.CreateManualSnapshot()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült pillanatképet készíteni.")
		return
	}
	s.logAudit(r, "info", "snapshot_create", meta.Name, "Kézi pillanatkép létrehozva", nil, nil)
	writeJSON(w, http.StatusCreated, map[string]any{"snapshot": meta, "summary": s.store.ListSnapshots()})
}

func (s *Server) handleGetSnapshot(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	snap, err := s.store.GetSnapshot(name)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A kért pillanatkép nem található.")
		default:
			writeError(w, http.StatusInternalServerError, err.Error())
		}
		return
	}
	if r.URL.Query().Get("download") == "1" {
		var buf bytes.Buffer
		enc := json.NewEncoder(&buf)
		enc.SetEscapeHTML(false)
		enc.SetIndent("", "  ")
		_ = enc.Encode(snap)
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filepath.Base(name)))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(buf.Bytes())
		return
	}
	writeJSON(w, http.StatusOK, snap)
}

func (s *Server) handleDeleteSnapshot(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	if err := s.store.DeleteSnapshot(name); err != nil {
		switch {
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A törlendő pillanatkép nem található.")
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült törölni a pillanatképet.")
		}
		return
	}
	s.logAudit(r, "info", "snapshot_delete", name, "Pillanatkép törölve", nil, nil)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "summary": s.store.ListSnapshots()})
}

func (s *Server) handlePruneSnapshots(w http.ResponseWriter, r *http.Request) {
	var body struct {
		KeepCount int `json:"keepCount"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if body.KeepCount < 1 {
		body.KeepCount = 10
	}
	removed, err := s.store.PruneOldSnapshots(body.KeepCount)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült törölni a régi pillanatképeket.")
		return
	}
	s.logAudit(r, "info", "snapshot_prune", "", "Régi pillanatképek törölve", nil, map[string]any{"removed": removed, "keepCount": body.KeepCount})
	writeJSON(w, http.StatusOK, map[string]any{"removed": removed, "summary": s.store.ListSnapshots()})
}

func (s *Server) handleGetSnapshotPreview(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	view := r.PathValue("view")
	data, mime, err := s.store.GetSnapshotPreview(name, view)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "Nem található nézetkép ehhez a pillanatképhez.")
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült betölteni a nézetképet.")
		}
		return
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleSaveSnapshotPreview(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	view := r.PathValue("view")
	data, err := readAllLimit(w, r, maxPreviewBodyBytes)
	if err != nil {
		writeError(w, http.StatusBadRequest, "A kép túl nagy (max 2 MB).")
		return
	}
	mime := strings.TrimSpace(strings.Split(r.Header.Get("Content-Type"), ";")[0])
	if err := s.store.SaveSnapshotPreview(name, view, mime, data); err != nil {
		switch {
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A pillanatkép nem található.")
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült elmenteni a nézetképet.")
		}
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleExportMigrationZip(w http.ResponseWriter, r *http.Request) {
	includeAuth := r.URL.Query().Get("includeAuth") == "1" || r.URL.Query().Get("includeAuth") == "true"
	includeProg := r.URL.Query().Get("includeProgram") == "1" || r.URL.Query().Get("includeProgram") == "true"
	exeDir := ""
	if s.exePath != "" {
		exeDir = filepath.Dir(s.exePath)
	}
	data, err := s.store.ExportMigrationZip(includeAuth, includeProg, exeDir)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elkészíteni a migrációs csomagot.")
		return
	}
	appName := s.store.AppName()
	if appName == "" {
		appName = "webdb"
	}
	filename := fmt.Sprintf("%s_migracio_%s.zip", sanitizeFilenameASCII(appName), time.Now().Format("2006-01-02"))
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(data)
}

func (s *Server) handleImportMigrationZip(w http.ResponseWriter, r *http.Request) {
	data, err := readAllLimit(w, r, maxMigrationZipByte)
	if err != nil {
		writeError(w, http.StatusBadRequest, "A ZIP fájl túl nagy vagy olvashatatlan (max 80 MB).")
		return
	}
	if err := s.store.ImportMigrationZip(data); err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült importálni a migrációs csomagot.")
		return
	}
	s.logAudit(r, "warn", "migration_import", "", "Teljes migrációs ZIP visszaállítva", nil, nil)
	s.broker.Publish("fields_changed", map[string]any{"action": "migration_import"})
	s.broker.Publish("data_changed", map[string]any{"action": "migration_import"})
	s.broker.Publish("settings_changed", map[string]any{
		"appName": s.store.AppName(),
		"parties": s.store.ListParties(),
	})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
