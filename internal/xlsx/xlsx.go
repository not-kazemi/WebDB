package xlsx

import (
	"archive/zip"
	"bytes"
	"encoding/xml"
	"fmt"
	"strconv"
	"strings"
	"unicode/utf8"
)

// Column defines one spreadsheet column header and optional numeric indicator formatting.
type Column struct {
	Header string
	Type   string
	Prefix string
	Suffix string
}

// Cell defines one cell value placed in a dedicated spreadsheet column.
type Cell struct {
	Value    any
	Display  string
	IsNumber bool
	NumVal   float64
}

func colLetter(index int) string {
	n := index + 1
	var buf [8]byte
	pos := len(buf)
	for n > 0 {
		n--
		pos--
		buf[pos] = byte('A' + (n % 26))
		n /= 26
	}
	return string(buf[pos:])
}

func stripInvalidXMLRunes(s string) string {
	var b strings.Builder
	b.Grow(len(s))
	for _, r := range s {
		if r == 0x9 || r == 0xA || r == 0xD || (r >= 0x20 && r <= 0xD7FF) || (r >= 0xE000 && r <= 0xFFFD) || (r >= 0x10000 && r <= 0x10FFFF) {
			b.WriteRune(r)
		}
	}
	return b.String()
}

func xmlEscape(s string) string {
	var buf bytes.Buffer
	_ = xml.EscapeText(&buf, []byte(stripInvalidXMLRunes(s)))
	return buf.String()
}

func quoteExcelFormatLiteral(s string) string {
	cleaned := strings.ReplaceAll(stripInvalidXMLRunes(s), `"`, `""`)
	return `"` + cleaned + `"`
}

func sanitizeSheetName(name string) string {
	s := strings.TrimSpace(stripInvalidXMLRunes(name))
	for _, bad := range []string{`\`, `/`, `?`, `*`, `[`, `]`, `:`} {
		s = strings.ReplaceAll(s, bad, " ")
	}
	s = strings.TrimSpace(s)
	if s == "" {
		s = "Adatbazis"
	}
	runes := []rune(s)
	if len(runes) > 31 {
		s = string(runes[:31])
	}
	return s
}

func formatCodeForColumn(col Column) string {
	base := "#,##0.##"
	if col.Prefix == "" && col.Suffix == "" {
		return base
	}
	var b strings.Builder
	if col.Prefix != "" {
		b.WriteString(quoteExcelFormatLiteral(col.Prefix + " "))
	}
	b.WriteString(base)
	if col.Suffix != "" {
		b.WriteString(quoteExcelFormatLiteral(" " + col.Suffix))
	}
	return b.String()
}

// BuildWorkbook builds a spec-compliant, zero-dependency .xlsx workbook with dedicated columns,
// styled bold header row, frozen pane, auto-filter, and auto-sized column widths.
func BuildWorkbook(sheetName string, cols []Column, rows [][]Cell) ([]byte, error) {
	sheetTitle := sanitizeSheetName(sheetName)
	if len(cols) == 0 {
		cols = []Column{{Header: "Adatbázis"}}
	}

	// Build custom number formats starting at numFmtId 164 for columns with prefix/suffix.
	numFmts := make([]string, 0)
	colNumStyleIdx := make([]int, len(cols))
	fmtToStyle := make(map[string]int)

	// Style indices:
	// 0 = default text/general
	// 1 = header (bold, #E8F3F7 fill, thin bottom border)
	// 2 = default numeric (#,##0.##)
	// 3+ = custom numeric formats with prefix/suffix
	nextStyleIdx := 3
	for i, c := range cols {
		if c.Prefix == "" && c.Suffix == "" {
			colNumStyleIdx[i] = 2
			continue
		}
		code := formatCodeForColumn(c)
		if idx, ok := fmtToStyle[code]; ok {
			colNumStyleIdx[i] = idx
			continue
		}
		numFmts = append(numFmts, code)
		fmtToStyle[code] = nextStyleIdx
		colNumStyleIdx[i] = nextStyleIdx
		nextStyleIdx++
	}

	// Compute readable column widths (12..48 chars).
	widths := make([]float64, len(cols))
	for i, c := range cols {
		w := utf8.RuneCountInString(c.Header) + 4
		if w < 12 {
			w = 12
		}
		if w > 48 {
			w = 48
		}
		widths[i] = float64(w)
	}
	for _, r := range rows {
		for i := 0; i < len(cols) && i < len(r); i++ {
			cell := r[i]
			sample := cell.Display
			if sample == "" && cell.IsNumber {
				sample = strconv.FormatFloat(cell.NumVal, 'f', -1, 64)
				if cols[i].Prefix != "" {
					sample = cols[i].Prefix + " " + sample
				}
				if cols[i].Suffix != "" {
					sample = sample + " " + cols[i].Suffix
				}
			}
			firstLine := sample
			if nl := strings.IndexByte(sample, '\n'); nl >= 0 {
				firstLine = sample[:nl]
			}
			w := float64(utf8.RuneCountInString(firstLine) + 4)
			if w > widths[i] {
				if w > 48 {
					w = 48
				}
				widths[i] = w
			}
		}
	}

	// Build styles.xml
	var styles bytes.Buffer
	styles.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`)
	styles.WriteString(`<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`)
	fmtCount := 1 + len(numFmts)
	fmt.Fprintf(&styles, `<numFmts count="%d">`, fmtCount)
	styles.WriteString(`<numFmt numFmtId="164" formatCode="#,##0.##"/>`)
	for i, code := range numFmts {
		fmt.Fprintf(&styles, `<numFmt numFmtId="%d" formatCode="%s"/>`, 165+i, xmlEscape(code))
	}
	styles.WriteString(`</numFmts>`)
	styles.WriteString(`<fonts count="2">`)
	styles.WriteString(`<font><sz val="11"/><color rgb="FF18222D"/><name val="Calibri"/></font>`)
	styles.WriteString(`<font><b/><sz val="11"/><color rgb="FF0E3A4A"/><name val="Calibri"/></font>`)
	styles.WriteString(`</fonts>`)
	styles.WriteString(`<fills count="3">`)
	styles.WriteString(`<fill><patternFill patternType="none"/></fill>`)
	styles.WriteString(`<fill><patternFill patternType="gray125"/></fill>`)
	styles.WriteString(`<fill><patternFill patternType="solid"><fgColor rgb="FFE8F3F7"/><bgColor indexed="64"/></patternFill></fill>`)
	styles.WriteString(`</fills>`)
	styles.WriteString(`<borders count="2">`)
	styles.WriteString(`<border><left/><right/><top/><bottom/><diagonal/></border>`)
	styles.WriteString(`<border><left/><right/><top/><bottom style="thin"><color rgb="FF9CC3D1"/></bottom><diagonal/></border>`)
	styles.WriteString(`</borders>`)
	styles.WriteString(`<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`)
	fmt.Fprintf(&styles, `<cellXfs count="%d">`, 3+len(numFmts))
	styles.WriteString(`<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>`)
	styles.WriteString(`<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" horizontal="left" wrapText="1"/></xf>`)
	styles.WriteString(`<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>`)
	for i := range numFmts {
		fmt.Fprintf(&styles, `<xf numFmtId="%d" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center" horizontal="right"/></xf>`, 165+i)
	}
	styles.WriteString(`</cellXfs>`)
	styles.WriteString(`<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`)
	styles.WriteString(`</styleSheet>`)

	// Build sheet1.xml
	lastCol := colLetter(len(cols) - 1)
	lastRow := len(rows) + 1
	dimensionRef := fmt.Sprintf("A1:%s%d", lastCol, lastRow)

	var sheet bytes.Buffer
	sheet.WriteString(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`)
	sheet.WriteString(`<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`)
	fmt.Fprintf(&sheet, `<dimension ref="%s"/>`, dimensionRef)
	sheet.WriteString(`<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`)
	sheet.WriteString(`<sheetFormatPr defaultRowHeight="20"/>`)
	sheet.WriteString(`<cols>`)
	for i, w := range widths {
		fmt.Fprintf(&sheet, `<col min="%d" max="%d" width="%.2f" customWidth="1"/>`, i+1, i+1, w)
	}
	sheet.WriteString(`</cols>`)
	sheet.WriteString(`<sheetData>`)

	// Header row (Row 1)
	sheet.WriteString(`<row r="1" ht="24" customHeight="1">`)
	for i, c := range cols {
		ref := fmt.Sprintf("%s1", colLetter(i))
		fmt.Fprintf(&sheet, `<c r="%s" s="1" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`, ref, xmlEscape(c.Header))
	}
	sheet.WriteString(`</row>`)

	// Data rows
	for rIdx, row := range rows {
		rowNum := rIdx + 2
		fmt.Fprintf(&sheet, `<row r="%d">`, rowNum)
		for cIdx := 0; cIdx < len(cols); cIdx++ {
			ref := fmt.Sprintf("%s%d", colLetter(cIdx), rowNum)
			if cIdx >= len(row) {
				fmt.Fprintf(&sheet, `<c r="%s" s="0" t="inlineStr"><is><t></t></is></c>`, ref)
				continue
			}
			cell := row[cIdx]
			if cell.IsNumber {
				styleID := colNumStyleIdx[cIdx]
				numStr := strconv.FormatFloat(cell.NumVal, 'g', 15, 64)
				fmt.Fprintf(&sheet, `<c r="%s" s="%d" t="n"><v>%s</v></c>`, ref, styleID, numStr)
				continue
			}
			text := cell.Display
			if text == "" && cell.Value != nil {
				text = fmt.Sprint(cell.Value)
			}
			fmt.Fprintf(&sheet, `<c r="%s" s="0" t="inlineStr"><is><t xml:space="preserve">%s</t></is></c>`, ref, xmlEscape(text))
		}
		sheet.WriteString(`</row>`)
	}

	sheet.WriteString(`</sheetData>`)
	fmt.Fprintf(&sheet, `<autoFilter ref="%s"/>`, dimensionRef)
	sheet.WriteString(`<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>`)
	sheet.WriteString(`</worksheet>`)

	// Package OOXML zip archive
	var out bytes.Buffer
	zw := zip.NewWriter(&out)

	files := []struct {
		name string
		data string
	}{
		{
			name: "[Content_Types].xml",
			data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
				`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
				`<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
				`<Default Extension="xml" ContentType="application/xml"/>` +
				`<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
				`<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
				`<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
				`</Types>`,
		},
		{
			name: "_rels/.rels",
			data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
				`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
				`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
				`</Relationships>`,
		},
		{
			name: "xl/workbook.xml",
			data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
				`<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
				fmt.Sprintf(`<sheets><sheet name="%s" sheetId="1" r:id="rId1"/></sheets>`, xmlEscape(sheetTitle)) +
				`</workbook>`,
		},
		{
			name: "xl/_rels/workbook.xml.rels",
			data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
				`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
				`<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
				`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
				`</Relationships>`,
		},
		{
			name: "xl/styles.xml",
			data: styles.String(),
		},
		{
			name: "xl/worksheets/sheet1.xml",
			data: sheet.String(),
		},
	}

	for _, f := range files {
		w, err := zw.Create(f.name)
		if err != nil {
			return nil, err
		}
		if _, err := w.Write([]byte(f.data)); err != nil {
			return nil, err
		}
	}
	if err := zw.Close(); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
