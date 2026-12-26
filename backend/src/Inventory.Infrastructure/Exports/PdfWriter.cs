using UglyToad.PdfPig.Content;
using UglyToad.PdfPig.Core;
using UglyToad.PdfPig.Fonts.Standard14Fonts;
using UglyToad.PdfPig.Writer;

namespace Inventory.Infrastructure.Exports;

/// <summary>
/// Writes an <see cref="ExportTable"/> as an A4 PDF with PdfPig (Apache-2.0): heading, figures, a table whose heading
/// row repeats on every page, totals, notes and "Page n of N". Wide tables (more than six columns) go landscape.
/// </summary>
internal static class PdfWriter
{
    public static byte[] Write(ExportTable table)
    {
        using var builder = new PdfDocumentBuilder();
        var layout = new PdfLayout(builder, landscape: table.Columns.Count > 6);
        layout.Heading(table.BusinessName, table.Title, table.Subtitle);

        if (table.Summary.Count > 0)
        {
            layout.Y -= 4;
            foreach (var figure in table.Summary)
            {
                layout.Paragraph($"{figure.Label}: {ExportText.Format(figure.Value, figure.Type, table.Zone)}", 9, layout.Regular);
            }
        }

        layout.Y -= 10;
        PdfTables.Draw(layout, table.Columns, table.Rows, table.Totals, table.Zone);

        if (table.Notes.Count > 0)
        {
            layout.Y -= 8;
            foreach (var note in table.Notes)
            {
                layout.Paragraph(note, 7.5, layout.Regular, 85);
            }
        }

        layout.Footers($"{table.BusinessName} · {table.Title}");
        return builder.Build();
    }
}

/// <summary>
/// A PDF being laid out top to bottom on A4 pages: the fonts, the current page and the pen's height (<see cref="Y"/>,
/// from the bottom as PDF counts). Text uses a system font with the ₹ sign (Arial on Windows, DejaVu Sans on Linux);
/// without one it falls back to Helvetica and writes "Rs." instead.
/// </summary>
internal sealed class PdfLayout
{
    public const double Margin = 36;
    public const double FooterSpace = 22;

    private readonly PdfDocumentBuilder _builder;
    private readonly bool _landscape;

    public PdfLayout(PdfDocumentBuilder builder, bool landscape)
    {
        _builder = builder;
        _landscape = landscape;
        (Regular, Bold, Unicode) = PdfFonts.Add(builder);
        NewPage();
    }

    public List<PdfPageBuilder> Pages { get; } = [];
    public PdfPageBuilder Page { get; private set; } = null!;
    public double Y { get; set; }
    public double Usable => Page.PageSize.Width - (2 * Margin);
    public PdfDocumentBuilder.AddedFont Regular { get; }
    public PdfDocumentBuilder.AddedFont Bold { get; }
    public bool Unicode { get; }

    /// <summary>The lowest the pen may go before the footer.</summary>
    public static double Bottom => Margin + FooterSpace;

    public void NewPage()
    {
        Page = _builder.AddPage(PageSize.A4, isPortrait: !_landscape);
        Pages.Add(Page);
        Y = Page.PageSize.Height - Margin;
    }

    /// <summary>Starts a new page unless <paramref name="height"/> still fits on this one.</summary>
    public void Need(double height)
    {
        if (Y - height < Bottom)
        {
            NewPage();
        }
    }

    public string Safe(string text) => Unicode ? text : PdfFonts.ToWinAnsi(text);

    public double Measure(string text, double size, PdfDocumentBuilder.AddedFont font)
    {
        if (text.Length == 0)
        {
            return 0;
        }

        var letters = Page.MeasureText(text, size, new PdfPoint(0, 0), font);
        return letters.Count == 0 ? 0 : letters[^1].EndBaseLine.X - letters[0].StartBaseLine.X;
    }

    /// <summary>The text, shortened with an ellipsis to fit the width.</summary>
    public string Fit(string text, double width, double size, PdfDocumentBuilder.AddedFont font)
    {
        text = Safe(text);
        if (Measure(text, size, font) <= width)
        {
            return text;
        }

        var ellipsis = Unicode ? "…" : "...";
        int low = 0, high = text.Length;
        while (low < high)
        {
            var mid = (low + high + 1) / 2;
            if (Measure(text[..mid] + ellipsis, size, font) <= width)
            {
                low = mid;
            }
            else
            {
                high = mid - 1;
            }
        }

        return low == 0 ? "" : text[..low].TrimEnd() + ellipsis;
    }

    /// <summary>Draws text with its baseline at y, in a grey level (0 black).</summary>
    public void Text(string text, double x, double y, double size, PdfDocumentBuilder.AddedFont font, byte grey = 0)
    {
        if (text.Length == 0)
        {
            return;
        }

        Page.SetTextAndFillColor(grey, grey, grey);
        Page.AddText(Safe(text), size, new PdfPoint(x, y), font);
        Page.ResetColor();
    }

    /// <summary>Writes lines of wrapped text, starting new pages as needed.</summary>
    public void Paragraph(string text, double size, PdfDocumentBuilder.AddedFont font, byte grey = 0)
    {
        foreach (var line in Wrap(Safe(text), Usable, size, font))
        {
            Need(size + 3);
            Y -= size + 3;
            Text(line, Margin, Y, size, font, grey);
        }
    }

    /// <summary>Business name, title and the lines under it.</summary>
    public void Heading(string business, string title, IEnumerable<string> lines)
    {
        Paragraph(business, 9, Regular, 85);
        Y -= 4;
        Paragraph(title, 16, Bold);
        Y -= 2;
        foreach (var line in lines)
        {
            Paragraph(line, 8, Regular, 85);
        }
    }

    /// <summary>A section heading, kept on the same page as at least <paramref name="keepWith"/> points of what follows.</summary>
    public void Section(string title, double keepWith = 60)
    {
        Need(24 + keepWith);
        Y -= 18;
        Text(title, Margin, Y, 11, Bold);
        Y -= 6;
    }

    /// <summary>"business · title" and "Page n of N" at the foot of every page, once the page count is known.</summary>
    public void Footers(string footer)
    {
        for (var i = 0; i < Pages.Count; i++)
        {
            var page = Pages[i];
            var pageText = $"Page {i + 1} of {Pages.Count}";
            page.SetTextAndFillColor(110, 110, 110);
            page.AddText(Safe(footer), 7, new PdfPoint(Margin, Margin - 12), Regular);
            var letters = page.MeasureText(pageText, 7, new PdfPoint(0, 0), Regular);
            var width = letters.Count == 0 ? 0 : letters[^1].EndBaseLine.X - letters[0].StartBaseLine.X;
            page.AddText(pageText, 7, new PdfPoint(page.PageSize.Width - Margin - width, Margin - 12), Regular);
            page.ResetColor();
        }
    }

    private IEnumerable<string> Wrap(string text, double width, double size, PdfDocumentBuilder.AddedFont font)
    {
        var line = "";
        foreach (var word in text.Split(' '))
        {
            var candidate = line.Length == 0 ? word : line + " " + word;
            if (line.Length > 0 && Measure(candidate, size, font) > width)
            {
                yield return line;
                line = word;
            }
            else
            {
                line = candidate;
            }
        }

        if (line.Length > 0)
        {
            yield return line;
        }
    }
}

/// <summary>Tables in a <see cref="PdfLayout"/>: column widths from the content, the heading row repeated on new pages.</summary>
internal static class PdfTables
{
    private const double BodySize = 8;
    private const double RowHeight = 13;
    private const double Pad = 3;

    /// <summary>The height a table of this many rows takes, to keep a short table on one page.</summary>
    public static double Height(int rows, bool totals = false) => ((rows + (totals ? 1 : 0) + 1) * RowHeight) + 4;

    public static void Draw(PdfLayout layout, IReadOnlyList<ExportColumn> columns, IReadOnlyList<object?[]> rows, object?[]? totals, TimeZoneInfo zone)
    {
        var widths = ColumnWidths(layout, columns, rows, zone);
        layout.Need((RowHeight * 2) + 4);
        Header(layout, columns, widths);
        foreach (var values in rows)
        {
            if (layout.Y - RowHeight < PdfLayout.Bottom)
            {
                layout.NewPage();
                Header(layout, columns, widths);
            }

            Row(layout, columns, widths, values, layout.Regular, zone);
        }

        if (totals is not null)
        {
            if (layout.Y - RowHeight < PdfLayout.Bottom)
            {
                layout.NewPage();
                Header(layout, columns, widths);
            }

            var cells = totals.ToArray();
            if (cells.Length > 0 && cells[0] is null)
            {
                cells[0] = "Total";
            }

            layout.Page.DrawLine(new PdfPoint(PdfLayout.Margin, layout.Y), new PdfPoint(PdfLayout.Margin + widths.Sum(), layout.Y), 0.8);
            Row(layout, columns, widths, cells, layout.Bold, zone);
        }

        if (rows.Count == 0)
        {
            layout.Paragraph("Nothing to show.", 8.5, layout.Regular, 85);
        }
    }

    /// <summary>Widths from the heading and the longest values (first rows), scaled to fill the page width.</summary>
    private static double[] ColumnWidths(PdfLayout layout, IReadOnlyList<ExportColumn> columns, IReadOnlyList<object?[]> rows, TimeZoneInfo zone)
    {
        var widths = new double[columns.Count];
        for (var c = 0; c < columns.Count; c++)
        {
            var column = columns[c];
            var widest = layout.Measure(layout.Safe(column.Label), BodySize, layout.Bold);
            foreach (var values in rows.Take(300))
            {
                var text = layout.Safe(ExportText.Format(c < values.Length ? values[c] : null, column.Type, zone));
                widest = Math.Max(widest, layout.Measure(text, BodySize, layout.Regular));
            }

            widths[c] = Math.Min(widest, 220) + (2 * Pad);
        }

        var total = widths.Sum();
        if (total > 0)
        {
            var scale = layout.Usable / total;
            for (var c = 0; c < widths.Length; c++)
            {
                widths[c] *= scale;
            }
        }

        return widths;
    }

    private static void Header(PdfLayout layout, IReadOnlyList<ExportColumn> columns, double[] widths)
    {
        var page = layout.Page;
        var top = layout.Y;
        page.SetTextAndFillColor(232, 234, 246);
        page.SetStrokeColor(232, 234, 246);
        page.DrawRectangle(new PdfPoint(PdfLayout.Margin, top - RowHeight - 2), widths.Sum(), RowHeight + 2, 0, fill: true);
        page.ResetColor();
        Cells(layout, columns, widths, columns.Select(c => (object?)c.Label).ToArray(), layout.Bold, top - RowHeight + 2, header: true, TimeZoneInfo.Utc);
        layout.Y = top - RowHeight - 2;
        page.SetStrokeColor(159, 163, 181);
        page.DrawLine(new PdfPoint(PdfLayout.Margin, layout.Y), new PdfPoint(PdfLayout.Margin + widths.Sum(), layout.Y), 0.6);
        page.ResetColor();
    }

    private static void Row(PdfLayout layout, IReadOnlyList<ExportColumn> columns, double[] widths, object?[] values, PdfDocumentBuilder.AddedFont font, TimeZoneInfo zone)
    {
        var top = layout.Y;
        Cells(layout, columns, widths, values, font, top - RowHeight + 3.5, header: false, zone);
        layout.Y = top - RowHeight;
        layout.Page.SetStrokeColor(213, 215, 226);
        layout.Page.DrawLine(new PdfPoint(PdfLayout.Margin, layout.Y), new PdfPoint(PdfLayout.Margin + widths.Sum(), layout.Y), 0.3);
        layout.Page.ResetColor();
    }

    private static void Cells(
        PdfLayout layout, IReadOnlyList<ExportColumn> columns, double[] widths, object?[] values, PdfDocumentBuilder.AddedFont font, double baseline, bool header,
        TimeZoneInfo zone)
    {
        var x = PdfLayout.Margin;
        for (var c = 0; c < columns.Count; c++)
        {
            var column = columns[c];
            var value = c < values.Length ? values[c] : null;
            var raw = header || value is string ? value as string ?? "" : ExportText.Format(value, column.Type, zone);
            var text = layout.Fit(raw, widths[c] - (2 * Pad), BodySize, font);
            if (text.Length > 0)
            {
                var textX = column.IsNumeric ? x + widths[c] - Pad - layout.Measure(text, BodySize, font) : x + Pad;
                layout.Page.AddText(text, BodySize, new PdfPoint(textX, baseline), font);
            }

            x += widths[c];
        }
    }
}

/// <summary>Finds a system TrueType font with the ₹ sign, once per process; Helvetica when none is installed.</summary>
internal static class PdfFonts
{
    private static readonly Lazy<(byte[] Regular, byte[] Bold)?> Files = new(Find);

    public static (PdfDocumentBuilder.AddedFont Regular, PdfDocumentBuilder.AddedFont Bold, bool Unicode) Add(PdfDocumentBuilder builder)
    {
        if (Files.Value is { } files && builder.CanUseTrueTypeFont(files.Regular, out _) && builder.CanUseTrueTypeFont(files.Bold, out _))
        {
            return (builder.AddTrueTypeFont(files.Regular), builder.AddTrueTypeFont(files.Bold), true);
        }

        return (builder.AddStandard14Font(Standard14Font.Helvetica), builder.AddStandard14Font(Standard14Font.HelveticaBold), false);
    }

    private static (byte[] Regular, byte[] Bold)? Find()
    {
        var windows = Environment.GetFolderPath(Environment.SpecialFolder.Fonts);
        (string Regular, string Bold)[] candidates =
        [
            (Path.Combine(windows, "arial.ttf"), Path.Combine(windows, "arialbd.ttf")),
            (Path.Combine(windows, "segoeui.ttf"), Path.Combine(windows, "segoeuib.ttf")),
            ("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
            ("/usr/share/fonts/TTF/DejaVuSans.ttf", "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf"),
            ("/usr/share/fonts/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf"),
            ("/System/Library/Fonts/Supplemental/Arial.ttf", "/System/Library/Fonts/Supplemental/Arial Bold.ttf"),
        ];
        foreach (var (regular, bold) in candidates)
        {
            try
            {
                if (File.Exists(regular) && File.Exists(bold))
                {
                    return (File.ReadAllBytes(regular), File.ReadAllBytes(bold));
                }
            }
            catch (IOException)
            {
                // try the next one
            }
            catch (UnauthorizedAccessException)
            {
                // try the next one
            }
        }

        return null;
    }

    /// <summary>Text Helvetica can show: ₹ as "Rs.", typographic marks as plain ones, anything else outside Latin-1 as "?".</summary>
    public static string ToWinAnsi(string text)
    {
        var result = new System.Text.StringBuilder(text.Length);
        foreach (var ch in text)
        {
            _ = ch switch
            {
                '₹' => result.Append("Rs."),
                '…' => result.Append("..."),
                '–' or '—' => result.Append('-'),
                '‘' or '’' => result.Append('\''),
                '“' or '”' => result.Append('"'),
                _ when ch is >= ' ' and <= '~' => result.Append(ch),
                _ when ch is >= '\u00A0' and <= '\u00FF' => result.Append(ch),
                _ => result.Append('?'),
            };
        }

        return result.ToString();
    }
}
