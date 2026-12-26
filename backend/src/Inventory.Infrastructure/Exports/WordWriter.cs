using DocumentFormat.OpenXml;
using DocumentFormat.OpenXml.Packaging;
using DocumentFormat.OpenXml.Wordprocessing;

namespace Inventory.Infrastructure.Exports;

/// <summary>
/// Writes an <see cref="ExportTable"/> as a .docx document with the Open XML SDK (MIT): heading, figures, a bordered
/// table whose heading row repeats on every page, totals and notes. Wide tables (more than six columns) go landscape.
/// </summary>
internal static class WordWriter
{
    private const string FontName = "Calibri";
    private const string Muted = "555555";
    private const string HeaderShade = "E8EAF6";

    public static byte[] Write(ExportTable table)
    {
        using var stream = new MemoryStream();
        using (var document = WordprocessingDocument.Create(stream, WordprocessingDocumentType.Document))
        {
            var main = document.AddMainDocumentPart();
            var body = new Body();
            main.Document = new Document(body);

            body.Append(Paragraph(table.BusinessName, size: 20, color: Muted));
            body.Append(Paragraph(table.Title, size: 32, bold: true));
            foreach (var line in table.Subtitle)
            {
                body.Append(Paragraph(line, size: 18, color: Muted));
            }

            foreach (var figure in table.Summary)
            {
                var paragraph = new Paragraph(Spacing());
                paragraph.Append(Run($"{figure.Label}: ", 20, bold: true));
                paragraph.Append(Run(ExportText.Format(figure.Value, figure.Type, table.Zone), 20));
                body.Append(paragraph);
            }

            body.Append(new Paragraph(Spacing()));
            body.Append(Table(table));

            foreach (var note in table.Notes)
            {
                body.Append(Paragraph(note, size: 16, color: Muted));
            }

            var landscape = table.Columns.Count > 6;
            body.Append(new SectionProperties(
                new PageSize
                {
                    Width = landscape ? 16838U : 11906U, // A4 in twentieths of a point
                    Height = landscape ? 11906U : 16838U,
                    Orient = landscape ? PageOrientationValues.Landscape : PageOrientationValues.Portrait,
                },
                new PageMargin { Top = 720, Bottom = 720, Left = 720U, Right = 720U, Header = 360U, Footer = 360U }));
            main.Document.Save();
        }

        return stream.ToArray();
    }

    private static Table Table(ExportTable table)
    {
        var border = new TableBorders(
            new TopBorder { Val = BorderValues.Single, Size = 4, Color = "9FA3B5" },
            new LeftBorder { Val = BorderValues.Single, Size = 4, Color = "9FA3B5" },
            new BottomBorder { Val = BorderValues.Single, Size = 4, Color = "9FA3B5" },
            new RightBorder { Val = BorderValues.Single, Size = 4, Color = "9FA3B5" },
            new InsideHorizontalBorder { Val = BorderValues.Single, Size = 4, Color = "D5D7E2" },
            new InsideVerticalBorder { Val = BorderValues.Single, Size = 4, Color = "D5D7E2" });
        // Child order follows the Open XML schema (Word refuses files that break it).
        var result = new Table(new TableProperties(
            new TableWidth { Width = "5000", Type = TableWidthUnitValues.Pct },
            border,
            new TableCellMarginDefault(
                new TopMargin { Width = "40", Type = TableWidthUnitValues.Dxa },
                new TableCellLeftMargin { Width = 80, Type = TableWidthValues.Dxa },
                new BottomMargin { Width = "40", Type = TableWidthUnitValues.Dxa },
                new TableCellRightMargin { Width = 80, Type = TableWidthValues.Dxa })));

        // The column grid must come right after the table properties; equal shares of the page (Word widens to fit).
        var usable = table.Columns.Count > 6 ? 16838 - 1440 : 11906 - 1440;
        var grid = new TableGrid();
        foreach (var _ in table.Columns)
        {
            grid.Append(new GridColumn { Width = (usable / Math.Max(table.Columns.Count, 1)).ToString(System.Globalization.CultureInfo.InvariantCulture) });
        }

        result.Append(grid);

        var header = new TableRow(new TableRowProperties(new TableHeader()));
        foreach (var column in table.Columns)
        {
            header.Append(Cell(column.Label, column.IsNumeric, bold: true, shade: HeaderShade));
        }

        result.Append(header);
        foreach (var values in table.Rows)
        {
            var row = new TableRow();
            for (var c = 0; c < table.Columns.Count; c++)
            {
                var column = table.Columns[c];
                row.Append(Cell(ExportText.Format(c < values.Length ? values[c] : null, column.Type, table.Zone), column.IsNumeric));
            }

            result.Append(row);
        }

        if (table.Totals is { } totals)
        {
            var row = new TableRow();
            for (var c = 0; c < table.Columns.Count; c++)
            {
                var column = table.Columns[c];
                var value = c < totals.Length ? totals[c] : null;
                var text = c == 0 && value is null ? "Total" : ExportText.Format(value, column.Type, table.Zone);
                row.Append(Cell(text, column.IsNumeric, bold: true));
            }

            result.Append(row);
        }

        return result;
    }

    private static TableCell Cell(string text, bool right, bool bold = false, string? shade = null)
    {
        var properties = new TableCellProperties();
        if (shade is not null)
        {
            properties.Append(new Shading { Val = ShadingPatternValues.Clear, Fill = shade, Color = "auto" });
        }

        var paragraph = new Paragraph(new ParagraphProperties(
            new SpacingBetweenLines { Before = "0", After = "0" },
            new Justification { Val = right ? JustificationValues.Right : JustificationValues.Left }));
        paragraph.Append(Run(text, 17, bold));
        return new TableCell(properties, paragraph);
    }

    private static Paragraph Paragraph(string text, int size, bool bold = false, string? color = null)
    {
        var paragraph = new Paragraph(Spacing());
        paragraph.Append(Run(text, size, bold, color));
        return paragraph;
    }

    private static ParagraphProperties Spacing() => new(new SpacingBetweenLines { Before = "0", After = "60" });

    /// <summary>A run of text; size is in half-points (Word's unit).</summary>
    private static Run Run(string text, int size, bool bold = false, string? color = null)
    {
        // Schema order: fonts, bold, colour, size.
        var properties = new RunProperties(new RunFonts { Ascii = FontName, HighAnsi = FontName, ComplexScript = FontName });
        if (bold)
        {
            properties.Append(new Bold());
        }

        if (color is not null)
        {
            properties.Append(new Color { Val = color });
        }

        properties.Append(new FontSize { Val = size.ToString(System.Globalization.CultureInfo.InvariantCulture) });

        return new Run(properties, new Text(Clean(text)) { Space = SpaceProcessingModeValues.Preserve });
    }

    private static string Clean(string text) =>
        text.Any(ch => char.IsControl(ch) && ch is not '\t') ? new string(text.Where(ch => !char.IsControl(ch) || ch is '\t').ToArray()) : text;
}
