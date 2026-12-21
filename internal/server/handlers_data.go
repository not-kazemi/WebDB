package server

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"webdb/internal/realtime"
	"webdb/internal/store"
	"webdb/internal/version"
)

const emptyTrashConfirmPhrase = "LOMTÁR VÉGLEGES TÖRLÉSE"

func (s *Server) handleGetData(w http.ResponseWriter, r *http.Request) {
	sess := sessionFromContext(r)
	utc, tzName, offsetMin := serverTimeMeta()
	changes := s.store.ListChanges()
	writeJSON(w, http.StatusOK, map[string]any{
		"appName":            s.store.AppName(),
		"currentParty":       partyInfoFromSession(sess),
		"currentDevice":      deviceFromContext(r),
		"parties":            s.store.ListParties(),
		"fields":             s.store.ListActiveFields(),
		"records":            s.store.ListRecords(),
		"savedFilters":       s.store.ListSavedFilters(),
		"trashCount":         s.store.TrashCount(),
		"changesCount":       len(changes),
		"presence":           s.presence.Snapshot(),
		"version":            version.Version,
		"serverTimeUtc":      utc,
		"serverTimezone":     tzName,
		"serverUtcOffsetMin": offsetMin,
		"draining":           s.draining.Load(),
	})
}

func (s *Server) handleGetTrash(w http.ResponseWriter, r *http.Request) {
	items := s.store.ListTrash()
	changes := s.store.ListChanges()
	writeJSON(w, http.StatusOK, map[string]any{
		"items":        items,
		"count":        len(items),
		"changes":      changes,
		"changesCount": len(changes),
	})
}

func (s *Server) handleRestoreTrash(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	sess := sessionFromContext(r)
	rec, err := s.store.RestoreRecord(id, sess.PartyName)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "A visszaállítandó elem nem található a lomtárban.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült visszaállítani a sort.")
		return
	}
	s.logAudit(r, "info", "trash_restore", rec.ID, "Sor visszaállítva a lomtárból", nil, nil)
	s.broker.Publish("data_changed", map[string]any{"action": "restore", "id": rec.ID})
	writeJSON(w, http.StatusOK, map[string]any{"record": rec})
}

func (s *Server) handleRevertChange(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	sess := sessionFromContext(r)
	rec, err := s.store.RevertChange(id, sess.PartyName)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "A visszaállítandó módosítás vagy sor nem található.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült visszaállítani a korábbi értéket.")
		return
	}
	s.logAudit(r, "info", "change_revert", id, "Mezőszintű módosítás visszaállítva", nil, map[string]any{"recordId": rec.ID})
	s.broker.Publish("data_changed", map[string]any{"action": "revert_change", "id": rec.ID})
	writeJSON(w, http.StatusOK, map[string]any{"record": rec})
}

func (s *Server) handleEmptyTrash(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ConfirmStep   int    `json:"confirmStep"`
		ConfirmPhrase string `json:"confirmPhrase"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "A lomtár ürítéséhez mind a 3 lépéses megerősítés szükséges.")
		return
	}
	if body.ConfirmStep != 3 || strings.TrimSpace(body.ConfirmPhrase) != emptyTrashConfirmPhrase {
		writeError(w, http.StatusBadRequest, "A végleges törléshez írja be pontosan: "+emptyTrashConfirmPhrase)
		return
	}
	delCleared, chgCleared, err := s.store.EmptyTrash()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült kiüríteni a lomtárat.")
		return
	}
	s.logAudit(r, "warn", "trash_empty", "", "Lomtár véglegesen kiürítve", nil, map[string]any{
		"deletedCleared": delCleared,
		"changesCleared": chgCleared,
	})
	s.broker.Publish("data_changed", map[string]any{"action": "empty_trash"})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":             true,
		"deletedCleared": delCleared,
		"changesCleared": chgCleared,
	})
}

func (s *Server) handleCreateField(w http.ResponseWriter, r *http.Request) {
	var body store.FieldInput
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	field, err := s.store.CreateFieldWithMeta(body)
	if err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült létrehozni a mezőt.")
		return
	}
	s.logAudit(r, "info", "field_create", field.ID, "Mező létrehozva: "+field.Name, nil, nil)
	s.broker.Publish("fields_changed", map[string]any{"action": "create", "id": field.ID})
	writeJSON(w, http.StatusCreated, map[string]any{"field": field})
}

func (s *Server) handleUpdateField(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body store.FieldInput
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	field, err := s.store.UpdateFieldWithMeta(id, body)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A módosítandó mező nem található.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani a mezőt.")
		}
		return
	}
	s.logAudit(r, "info", "field_update", field.ID, "Mező módosítva: "+field.Name, nil, nil)
	s.broker.Publish("fields_changed", map[string]any{"action": "update", "id": field.ID})
	writeJSON(w, http.StatusOK, map[string]any{"field": field})
}

func (s *Server) handleReorderFields(w http.ResponseWriter, r *http.Request) {
	var body struct {
		OrderedIDs []string `json:"orderedIds"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.store.ReorderFields(body.OrderedIDs); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült menteni a mezők sorrendjét.")
		return
	}
	s.broker.Publish("fields_changed", map[string]any{"action": "reorder"})
	writeJSON(w, http.StatusOK, map[string]any{"fields": s.store.ListActiveFields()})
}

func (s *Server) handleUpdateFieldOptions(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		Options      []string          `json:"options"`
		RenameMap    map[string]string `json:"renameMap"`
		ClearRemoved bool              `json:"clearRemoved"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	field, migrated, err := s.store.UpdateFieldOptions(id, body.Options, body.RenameMap, body.ClearRemoved)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A módosítandó mező nem található.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani az oszlopokat.")
		}
		return
	}

	s.broker.Publish("fields_changed", map[string]any{"action": "options", "id": id})
	if migrated > 0 {
		s.broker.Publish("data_changed", map[string]any{"action": "migrate_options", "id": id})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"field":           field,
		"migratedRecords": migrated,
	})
}

func (s *Server) handleUpdateFieldWipLimits(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		WipLimits map[string]int `json:"wipLimits"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	field, err := s.store.UpdateFieldWipLimits(id, body.WipLimits)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A módosítandó mező nem található.")
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült menteni a WIP-limiteket.")
		}
		return
	}
	s.broker.Publish("fields_changed", map[string]any{"action": "wip", "id": field.ID})
	writeJSON(w, http.StatusOK, map[string]any{"field": field})
}

func (s *Server) handleDeleteField(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if err := s.store.ArchiveField(id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Az eltávolítandó mező nem található.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült eltávolítani a mezőt.")
		return
	}
	s.logAudit(r, "info", "field_archive", id, "Mező archiválva", nil, nil)
	s.broker.Publish("fields_changed", map[string]any{"action": "archive", "id": id})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleCreateRecord(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Values map[string]any `json:"values"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	sess := sessionFromContext(r)
	rec, err := s.store.CreateRecord(body.Values, sess.PartyName)
	if err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült menteni az új sort.")
		return
	}
	s.logAudit(r, "info", "record_create", rec.ID, "Új sor létrehozva", nil, nil)
	s.broker.Publish("data_changed", map[string]any{"action": "create", "id": rec.ID})
	writeJSON(w, http.StatusCreated, map[string]any{"record": rec})
}

func (s *Server) handleUpdateRecord(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		Values            map[string]any `json:"values"`
		ExpectedUpdatedAt string         `json:"expectedUpdatedAt"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	var expected *time.Time
	if strings.TrimSpace(body.ExpectedUpdatedAt) != "" {
		parsed, err := time.Parse(time.RFC3339Nano, strings.TrimSpace(body.ExpectedUpdatedAt))
		if err != nil {
			writeError(w, http.StatusBadRequest, "Érvénytelen módosítási időbélyeg.")
			return
		}
		expected = &parsed
	}

	sess := sessionFromContext(r)
	rec, err := s.store.UpdateRecord(id, body.Values, sess.PartyName, expected)
	if err != nil {
		switch {
		case errors.Is(err, store.ErrNotFound):
			writeError(w, http.StatusNotFound, "A módosítandó sor nem található.")
		case errors.Is(err, store.ErrConflict):
			payload := map[string]any{
				"error": "Ezt a sort közben a másik fél módosította. Kérjük, töltse be a friss adatokat a felülírás elkerülése érdekében.",
				"code":  "CONFLICT",
			}
			if latest, ok := s.store.GetRecord(id); ok {
				payload["latestRecord"] = latest
			}
			writeJSON(w, http.StatusConflict, payload)
		case errors.Is(err, store.ErrValidation):
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
		default:
			writeError(w, http.StatusInternalServerError, "Nem sikerült módosítani a sort.")
		}
		return
	}
	s.logAudit(r, "info", "record_update", rec.ID, "Sor módosítva", nil, nil)
	s.broker.Publish("data_changed", map[string]any{"action": "update", "id": rec.ID})
	writeJSON(w, http.StatusOK, map[string]any{"record": rec})
}

func (s *Server) handleIgnoreDuplicates(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	var body struct {
		IgnoredDuplicates []string `json:"ignoredDuplicates"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	rec, err := s.store.UpdateRecordIgnoredDuplicates(id, body.IgnoredDuplicates)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "A sor nem található.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült elmenteni a duplikátum-mellőzést.")
		return
	}
	s.broker.Publish("data_changed", map[string]any{"action": "ignore_duplicates", "id": rec.ID})
	writeJSON(w, http.StatusOK, map[string]any{"record": rec})
}

func (s *Server) handleDeleteRecord(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	sess := sessionFromContext(r)
	deleted, err := s.store.SoftDeleteRecord(id, sess.PartyName)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Az eltávolítandó sor nem található.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült eltávolítani a sort.")
		return
	}
	s.logAudit(r, "info", "record_delete", deleted.ID, "Sor lomtárba helyezve", nil, nil)
	s.broker.Publish("data_changed", map[string]any{"action": "soft_delete", "id": deleted.ID})
	writeJSON(w, http.StatusOK, map[string]any{
		"ok":         true,
		"deleted":    deleted,
		"trashCount": s.store.TrashCount(),
	})
}

func (s *Server) handleBulkCreateRecords(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Items []map[string]any `json:"items"`
	}
	if err := decodeJSONLimit(w, r, &body, maxImportJSONBytes); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess := sessionFromContext(r)
	created, err := s.store.BulkCreateRecords(body.Items, sess.PartyName, sess.PartyID)
	if err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült csoportosan létrehozni a sorokat.")
		return
	}
	s.logAudit(r, "info", "record_bulk_create", "", "Csoportos sor létrehozás", nil, map[string]any{"count": len(created)})
	s.broker.Publish("data_changed", map[string]any{"action": "bulk_create", "count": len(created)})
	writeJSON(w, http.StatusCreated, map[string]any{"records": created, "count": len(created)})
}

func (s *Server) handleBulkUpdateRecords(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs         []string       `json:"ids"`
		PatchValues map[string]any `json:"patchValues"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess := sessionFromContext(r)
	updated, err := s.store.BulkUpdateRecords(body.IDs, body.PatchValues, sess.PartyName, sess.PartyID)
	if err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült csoportosan módosítani a sorokat.")
		return
	}
	s.logAudit(r, "info", "record_bulk_update", "", "Csoportos sor módosítás", nil, map[string]any{"count": len(updated)})
	s.broker.Publish("data_changed", map[string]any{"action": "bulk_update", "count": len(updated)})
	writeJSON(w, http.StatusOK, map[string]any{"records": updated, "count": len(updated)})
}

func (s *Server) handleBulkDeleteRecords(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess := sessionFromContext(r)
	deleted, err := s.store.BulkDeleteRecords(body.IDs, sess.PartyName)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült csoportosan eltávolítani a sorokat.")
		return
	}
	s.logAudit(r, "info", "record_bulk_delete", "", "Csoportos eltávolítás", nil, map[string]any{"count": len(deleted)})
	s.broker.Publish("data_changed", map[string]any{"action": "bulk_delete", "count": len(deleted)})
	writeJSON(w, http.StatusOK, map[string]any{"deleted": deleted, "count": len(deleted), "trashCount": s.store.TrashCount()})
}

func (s *Server) handleBulkDuplicateRecords(w http.ResponseWriter, r *http.Request) {
	var body struct {
		IDs []string `json:"ids"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess := sessionFromContext(r)
	created, err := s.store.BulkDuplicateRecords(body.IDs, sess.PartyName, sess.PartyID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült csoportosan másolni a sorokat.")
		return
	}
	s.logAudit(r, "info", "record_bulk_duplicate", "", "Csoportos másolás", nil, map[string]any{"count": len(created)})
	s.broker.Publish("data_changed", map[string]any{"action": "bulk_duplicate", "count": len(created)})
	writeJSON(w, http.StatusCreated, map[string]any{"records": created, "count": len(created)})
}

func (s *Server) handleReorderRecords(w http.ResponseWriter, r *http.Request) {
	var body struct {
		FieldID     string   `json:"fieldId"`
		ColumnValue string   `json:"columnValue"`
		OrderedIDs  []string `json:"orderedIds"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess := sessionFromContext(r)
	if err := s.store.ReorderRecords(body.FieldID, body.ColumnValue, body.OrderedIDs, sess.PartyName); err != nil {
		writeError(w, http.StatusInternalServerError, "Nem sikerült elmenteni a kártyasorrendet.")
		return
	}
	s.broker.Publish("data_changed", map[string]any{"action": "reorder_records", "fieldId": body.FieldID})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleListSavedFilters(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"filters": s.store.ListSavedFilters()})
}

func (s *Server) handleSaveFilter(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name          string `json:"name"`
		Query         string `json:"query"`
		CreatorFilter string `json:"creatorFilter"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess := sessionFromContext(r)
	sf, err := s.store.SaveFilter(body.Name, body.Query, body.CreatorFilter, sess.PartyName)
	if err != nil {
		if errors.Is(err, store.ErrValidation) {
			writeError(w, http.StatusBadRequest, store.ValidationMessage(err))
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült elmenteni a szűrőt.")
		return
	}
	s.broker.Publish("data_changed", map[string]any{"action": "saved_filter_create"})
	writeJSON(w, http.StatusCreated, map[string]any{"filter": sf, "filters": s.store.ListSavedFilters()})
}

func (s *Server) handleDeleteSavedFilter(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.PathValue("id"))
	if err := s.store.DeleteSavedFilter(id); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "A szűrő nem található.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Nem sikerült törölni a szűrőt.")
		return
	}
	s.broker.Publish("data_changed", map[string]any{"action": "saved_filter_delete"})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "filters": s.store.ListSavedFilters()})
}

func (s *Server) handleGetPresence(w http.ResponseWriter, r *http.Request) {
	snap := s.presence.Snapshot()
	writeJSON(w, http.StatusOK, map[string]any{
		"online":  snap.Online,
		"editing": snap.Editing,
		"parties": s.store.ListParties(),
	})
}

func (s *Server) handleSetEditing(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Active      bool   `json:"active"`
		TargetType  string `json:"targetType"`
		TargetID    string `json:"targetId"`
		TargetLabel string `json:"targetLabel"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	sess := sessionFromContext(r)
	dev := deviceFromContext(r)
	if !body.Active {
		s.presence.SetEditing(sess.ID, nil)
	} else {
		tt := strings.TrimSpace(body.TargetType)
		if tt != "field" {
			tt = "record"
		}
		s.presence.SetEditing(sess.ID, &realtime.EditingState{
			PartyID:        sess.PartyID,
			PartyName:      sess.PartyName,
			DeviceCategory: dev.Category,
			DeviceDetail:   dev.Detail,
			TargetType:     tt,
			TargetID:       strings.TrimSpace(body.TargetID),
			TargetLabel:    strings.TrimSpace(body.TargetLabel),
		})
	}
	snap := s.presence.Snapshot()
	s.broker.Publish("presence_changed", map[string]any{"presence": snap})
	writeJSON(w, http.StatusOK, map[string]any{"presence": snap})
}
