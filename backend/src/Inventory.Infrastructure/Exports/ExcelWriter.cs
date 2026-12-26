using System.Globalization;
using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Spreadsheet;
using Inventory.Application.Reports;

namespace Inventory.Infrastructure.Exports;

/// <summary>
/// Writes an <see cref="ExportTable"/> as an .xlsx workbook with the Open XML SDK (MIT). Numbers and dates stay real
/// numbers and dates (with ₹, quantity and date formats) so the sheet can be summed and sorted; text is written as
/// text cells, never as formulas, so a product name starting with "=" cannot run anything.
/// </summary>
internal static class ExcelWriter
{
    // Cell style indexes, in the order the stylesheet below lists them.
    private const uint Plain = 0;
    private const uint Title = 1;
    private const uint Subtitle = 2;
    private const uint Header = 3;
    private const uint HeaderRight = 4;
    private const uint Money = 5;
    private const uint Quantity = 6;
    private const uint Number = 7;
    private const uint Percent = 8;
    private const uint Date = 9;
    private const uint DateTime = 10;
    private const uint Bold = 11; // totals row and figure labels
    private const uint BoldMoney = 12;
    private const uint BoldQuantity = 13;
    private const uint BoldNumber = 14;
    private const uint BoldPercent = 15;

    public static byte[] Write(ExportTable table)
    {
        using var stream = new MemoryStream();
        using (var document = SpreadsheetDocument.Create(stream, SpreadsheetDocumentType.Workbook))
        {
            var workbookPart = document.AddWorkbookPart();
            workbookPart.Workbook = new Workbook();
            var styles = workbookPart.AddNewPart<WorkbookStylesPart>();
            styles.Stylesheet = Stylesheet();

            var sheetPart = workbookPart.AddNewPart<WorksheetPart>();
            var data = new SheetData();
            uint row = 0;

            Row NewRow()
            {
                var r = new Row { RowIndex = ++row };
                data.Append(r);
                return r;
            }

            // Heading block: business, title, details, figures.
            NewRow().Append(Text(1, row, table.BusinessName, Subtitle));
            NewRow().Append(Text(1, row, table.Title, Title));
            foreach (var line in table.Subtitle)
            {
                NewRow().Append(Text(1, row, line, Subtitle));
            }

            foreach (var figure in table.Summary)
            {
                var r = NewRow();
                r.Append(Text(1, row, figure.Label, Bold));
                r.Append(Value(2, row, figure.Value, figure.Type, bold: false));
            }

            row++; // blank line before the table
            var headerRow = NewRow();
            var headerIndex = row;
            for (var c = 0; c < table.Columns.Count; c++)
            {
                var column = table.Columns[c];
                headerRow.Append(Text(c + 1, row, column.Label, column.IsNumeric ? HeaderRight : Header));
            }

            foreach (var values in table.Rows)
            {
                var r = NewRow();
                for (var c = 0; c < table.Columns.Count; c++)
                {
                    r.Append(Value(c + 1, row, c < values.Length ? values[c] : null, table.Columns[c].Type, bold: false, table.Zone));
                }
            }

            var lastDataRow = row;
            if (table.Totals is { } totals)
            {
                var r = NewRow();
                for (var c = 0; c < table.Columns.Count; c++)
                {
                    var value = c < totals.Length ? totals[c] : null;
                    r.Append(c == 0 && value is null ? Text(1, row, "Total", Bold) : Value(c + 1, row, value, table.Columns[c].Type, bold: true, table.Zone));
                }
            }

            if (table.Notes.Count > 0)
            {
                row++;
                foreach (var note in table.Notes)
                {
                    NewRow().Append(Text(1, row, note, Subtitle));
                }
            }

            var worksheet = new Worksheet();
            worksheet.Append(new SheetViews(new SheetView(new Pane
            {
                VerticalSplit = headerIndex,
                TopLeftCell = Reference(1, headerIndex + 1),
                ActivePane = PaneValues.BottomLeft,
                State = PaneStateValues.Frozen,
            }) { WorkbookViewId = 0 }));
            worksheet.Append(Columns(table));
            worksheet.Append(data);
            if (table.Columns.Count > 0)
            {
                worksheet.Append(new AutoFilter { Reference = $"{Reference(1, headerIndex)}:{Reference(table.Columns.Count, Math.Max(headerIndex, lastDataRow))}" });
            }

            sheetPart.Worksheet = worksheet;
            workbookPart.Workbook.Append(new Sheets(new Sheet
            {
                Id = workbookPart.GetIdOfPart(sheetPart),
                SheetId = 1,
                Name = SheetName(table.Title),
            }));
            workbookPart.Workbook.Save();
        }

        return stream.ToArray();
    }

    private static Cell Text(int column, uint row, string text, uint style) => new()
    {
        CellReference = Reference(column, row),
        DataType = CellValues.InlineString,
        InlineString = new InlineString(new DocumentFormat.OpenXml.Spreadsheet.Text(Clean(text)) { Space = SpaceProcessingModeValues.Preserve }),
        StyleIndex = style,
    };

    private static Cell Value(int column, uint row, object? value, string type, bool bold, TimeZoneInfo? zone = null)
    {
        var reference = Reference(column, row);
        switch (value)
        {
            case null:
                return new Cell { CellReference = reference, StyleIndex = bold ? Bold : Plain };
            case string text:
                return Text(column, row, text, bold ? Bold : Plain);
            case DateOnly date:
                return NumberCell(reference, date.ToDateTime(TimeOnly.MinValue).ToOADate(), Date);
            case DateTimeOffset instant:
                return NumberCell(reference, TimeZoneInfo.ConvertTime(instant, zone ?? TimeZoneInfo.Utc).DateTime.ToOADate(), DateTime);
            case System.DateTime local:
                return NumberCell(reference, local.ToOADate(), DateTime);
            case bool flag:
                return Text(column, row, flag ? "Yes" : "No", bold ? Bold : Plain);
        }

        if (ExportText.ToDecimal(value) is { } number)
        {
            var style = type switch
            {
                ReportValueTypes.Money => bold ? BoldMoney : Money,
                ReportValueTypes.Quantity => bold ? BoldQuantity : Quantity,
                ReportValueTypes.Percent => bold ? BoldPercent : Percent,
                _ => bold ? BoldNumber : Number,
            };
            return new Cell
            {
                CellReference = reference,
                DataType = CellValues.Number,
                CellValue = new CellValue(number.ToString("0.############################", CultureInfo.InvariantCulture)), // no trailing zeros
                StyleIndex = style,
            };
        }

        return Text(column, row, Convert.ToString(value, CultureInfo.InvariantCulture) ?? "", bold ? Bold : Plain);
    }

    private static Cell NumberCell(string reference, double value, uint style) => new()
    {
        CellReference = reference,
        DataType = CellValues.Number,
        CellValue = new CellValue(value.ToString("R", CultureInfo.InvariantCulture)),
        StyleIndex = style,
    };

    /// <summary>Column widths from the longest value shown in each column (capped), so the sheet opens readable.</summary>
    private static Columns Columns(ExportTable table)
    {
        var columns = new Columns();
        for (var c = 0; c < table.Columns.Count; c++)
        {
            var type = table.Columns[c].Type;
            var widest = table.Columns[c].Label.Length;
            foreach (var values in table.Rows.Take(2000))
            {
                widest = Math.Max(widest, ExportText.Format(c < values.Length ? values[c] : null, type, table.Zone).Length);
            }

            columns.Append(new Column { Min = (uint)c + 1, Max = (uint)c + 1, Width = Math.Clamp(widest + 3, 8, 60), CustomWidth = true });
        }

        return columns;
    }

    private static Stylesheet Stylesheet()
    {
        var formats = new NumberingFormats(
            new NumberingFormat { NumberFormatId = 164, FormatCode = "\"₹\"#,##0.00;-\"₹\"#,##0.00" },
            new NumberingFormat { NumberFormatId = 165, FormatCode = "#,##0.###" },
            new NumberingFormat { NumberFormatId = 166, FormatCode = "0.0\"%\"" },
            new NumberingFormat { NumberFormatId = 167, FormatCode = "dd mmm yyyy" },
            new NumberingFormat { NumberFormatId = 168, FormatCode = "dd mmm yyyy h:mm AM/PM" })
        { Count = 5 };

        var fonts = new Fonts(
            new Font(new FontSize { Val = 11 }, new FontName { Val = "Calibri" }),
            new Font(new Bold(), new FontSize { Val = 14 }, new FontName { Val = "Calibri" }),
            new Font(new FontSize { Val = 10 }, new Color { Rgb = "FF555555" }, new FontName { Val = "Calibri" }),
            new Font(new Bold(), new FontSize { Val = 11 }, new FontName { Val = "Calibri" }))
        { Count = 4 };

        var fills = new Fills(
            new Fill(new PatternFill { PatternType = PatternValues.None }),
            new Fill(new PatternFill { PatternType = PatternValues.Gray125 }),
            new Fill(new PatternFill(new ForegroundColor { Rgb = "FFE8EAF6" }) { PatternType = PatternValues.Solid }))
        { Count = 3 };

        var borders = new Borders(
            new Border(),
            new Border(new LeftBorder(), new RightBorder(), new TopBorder(), new BottomBorder(new Color { Rgb = "FF9FA3B5" }) { Style = BorderStyleValues.Thin }, new DiagonalBorder()))
        { Count = 2 };

        static CellFormat Format(uint numberFormat = 0, uint font = 0, uint fill = 0, uint border = 0, bool right = false)
        {
            var format = new CellFormat
            {
                NumberFormatId = numberFormat,
                FontId = font,
                FillId = fill,
                BorderId = border,
                ApplyNumberFormat = numberFormat != 0,
                ApplyFont = font != 0,
                ApplyFill = fill != 0,
                ApplyBorder = border != 0,
            };
            if (right)
            {
                format.Append(new Alignment { Horizontal = HorizontalAlignmentValues.Right });
                format.ApplyAlignment = true;
            }

            return format;
        }

        var cellFormats = new CellFormats(
            Format(),                                   // Plain
            Format(font: 1),                            // Title
            Format(font: 2),                            // Subtitle
            Format(font: 3, fill: 2, border: 1),        // Header
            Format(font: 3, fill: 2, border: 1, right: true), // HeaderRight
            Format(164),                                // Money
            Format(165),                                // Quantity
            Format(3),                                  // Number (#,##0)
            Format(166),                                // Percent
            Format(167),                                // Date
            Format(168),                                // DateTime
            Format(font: 3),                            // Bold
            Format(164, font: 3),                       // BoldMoney
            Format(165, font: 3),                       // BoldQuantity
            Format(3, font: 3),                         // BoldNumber
            Format(166, font: 3))                       // BoldPercent
        { Count = 16 };

        return new Stylesheet(formats, fonts, fills, borders, new CellStyleFormats(new CellFormat()) { Count = 1 }, cellFormats);
    }

    private static string Reference(int column, uint row)
    {
        var name = "";
        for (var c = column; c > 0; c = (c - 1) / 26)
        {
            name = (char)('A' + ((c - 1) % 26)) + name;
        }

        return name + row.ToString(CultureInfo.InvariantCulture);
    }

    /// <summary>Excel sheet names: at most 31 characters, none of : \ / ? * [ ].</summary>
    private static string SheetName(string title)
    {
        var name = new string(title.Where(ch => ch is not (':' or '\\' or '/' or '?' or '*' or '[' or ']')).ToArray()).Trim();
        return name.Length == 0 ? "Export" : name[..Math.Min(name.Length, 31)];
    }

    /// <summary>Drops control characters XML cannot hold.</summary>
    private static string Clean(string text) =>
        text.Any(ch => char.IsControl(ch) && ch is not ('\t' or '\n' or '\r'))
            ? new string(text.Where(ch => !char.IsControl(ch) || ch is '\t' or '\n' or '\r').ToArray())
            : text;
}
