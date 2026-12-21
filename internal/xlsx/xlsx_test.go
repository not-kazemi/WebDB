package xlsx

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"io"
	"strings"
	"testing"
)

func TestBuildWorkbookStructureAndWideColumns(t *testing.T) {
	cols := make([]Column, 28)
	row := make([]Cell, 28)
	for i := range cols {
		cols[i] = Column{Header: fmt.Sprintf("Oszlop %d", i+1)}
		row[i] = Cell{Display: "Árvíztűrő tükörfúrógép"}
	}
	cols[1] = Column{Header: "Egységár", Type: "number", Suffix: "Ft"}
	row[1] = Cell{IsNumber: true, NumVal: 1250.5, Display: "1250,5 Ft"}
	cols[2] = Column{Header: "Megjegyzés", Prefix: "ID"}
	row[2] = Cell{Display: "Teszt\x00szöveg"}

	data, err := BuildWorkbook("Közös/Adatbázis*", cols, [][]Cell{row})
	if err != nil {
		t.Fatalf("BuildWorkbook failed: %v", err)
	}

	zr, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatalf("invalid zip: %v", err)
	}

	parts := make(map[string]string)
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatalf("open %s: %v", f.Name, err)
		}
		b, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			t.Fatalf("read %s: %v", f.Name, err)
		}
		// Ensure every XML part parses cleanly.
		var sink any
		if err := xml.Unmarshal(b, &sink); err != nil {
			t.Fatalf("XML invalid in %s: %v\n%s", f.Name, err, string(b))
		}
		parts[f.Name] = string(b)
	}

	sheet := parts["xl/worksheets/sheet1.xml"]
	for _, needle := range []string{`r="A1"`, `r="B1"`, `r="AA1"`, `r="AB1"`, `r="B2"`, `t="n"`, `<v>1250.5</v>`, `Árvíztűrő tükörfúrógép`, `state="frozen"`, `<autoFilter ref="A1:AB2"/>`} {
		if !strings.Contains(sheet, needle) {
			t.Errorf("sheet1.xml missing %q", needle)
		}
	}
	if !strings.Contains(parts["xl/styles.xml"], `Ft`) {
		t.Errorf("styles.xml missing custom Ft format")
	}
	if !strings.Contains(parts["xl/workbook.xml"], `name="Közös Adatbázis"`) {
		t.Errorf("workbook.xml sheet name not sanitized: %s", parts["xl/workbook.xml"])
	}
}
