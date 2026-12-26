namespace Inventory.Domain.Billing;

/// <summary>One bill line as entered: quantity in the sold unit, price per that unit in rupees.</summary>
public sealed record BillLineInput(decimal Quantity, decimal UnitPrice, decimal DiscountPercent, decimal? DiscountAmount, decimal GstRate, bool PriceIncludesTax);

/// <summary>
/// A bill to total. <paramref name="ChargeTax"/> is false for a bill of supply (composition or unregistered seller, or
/// GST switched off): no GST is added or backed out. <paramref name="InvoiceDiscount"/> is an amount off the bill.
/// </summary>
public sealed record BillInput(IReadOnlyList<BillLineInput> Lines, decimal InvoiceDiscount, bool Interstate, bool ChargeTax, bool RoundOff);

public sealed record BillLineResult(
    decimal Gross,
    decimal LineDiscount,
    decimal InvoiceDiscountShare,
    decimal Taxable,
    decimal TaxRate,
    decimal Cgst,
    decimal Sgst,
    decimal Igst,
    decimal LineTotal);

public sealed record BillTaxRow(decimal Rate, decimal Taxable, decimal Cgst, decimal Sgst, decimal Igst);

public sealed record BillResult(
    IReadOnlyList<BillLineResult> Lines,
    decimal Subtotal,
    decimal ItemDiscountTotal,
    decimal InvoiceDiscount,
    decimal Taxable,
    decimal Cgst,
    decimal Sgst,
    decimal Igst,
    decimal RoundOff,
    decimal GrandTotal,
    IReadOnlyList<BillTaxRow> TaxSummary);

/// <summary>
/// Bill totals and GST (docs/design/04 §3.2, ADR 0007). Mirrored exactly by <c>packages/shared/src/bill.ts</c>; the
/// shared vectors in <c>packages/shared/src/bill-vectors.json</c> run against both.
/// <para>
/// All arithmetic is in whole paise with exact integer division rounded half-up, so C# and TypeScript cannot drift.
/// Per line: gross = quantity × price; the line discount comes off; the bill discount is shared over the lines
/// pro-rata on their net amount (the last line takes the remainder). A price that includes GST is the amount the
/// customer pays: the GST inside it is backed out and CGST and SGST are equal halves, so the line total stays the
/// shelf price. A price before GST has CGST = SGST = rate/2 of the taxable value added, or IGST = rate between states.
/// </para>
/// </summary>
public static class BillCalculator
{
    public const int PriceDecimals = 2;
    public const int DiscountPercentDecimals = 2;

    public static BillResult Calculate(BillInput input)
    {
        ArgumentNullException.ThrowIfNull(input);
        var lines = input.Lines;
        var gross = new long[lines.Count];
        var discount = new long[lines.Count];
        var net = new long[lines.Count];
        for (var i = 0; i < lines.Count; i++)
        {
            var line = lines[i];
            // quantity in thousandths × price in paise = paise × 1000
            gross[i] = DivideHalfUp((Int128)Milli(line.Quantity) * Paise(line.UnitPrice), 1000);
            discount[i] = line.DiscountAmount is { } amount
                ? Paise(amount)
                : DivideHalfUp((Int128)gross[i] * Hundredths(line.DiscountPercent), 10_000);
            net[i] = gross[i] - discount[i];
            if (discount[i] < 0 || net[i] < 0)
            {
                throw new ArgumentException($"Line {i + 1}: the discount is more than the line amount.", nameof(input));
            }
        }

        var invoiceDiscount = Paise(input.InvoiceDiscount);
        var shares = Share(invoiceDiscount, net);

        var results = new List<BillLineResult>(lines.Count);
        for (var i = 0; i < lines.Count; i++)
        {
            var line = lines[i];
            var amount = net[i] - shares[i];
            var rate = input.ChargeTax ? Hundredths(line.GstRate) : 0;
            long taxable, cgst = 0, sgst = 0, igst = 0;
            if (rate == 0)
            {
                taxable = amount;
            }
            else if (line.PriceIncludesTax)
            {
                if (input.Interstate)
                {
                    igst = DivideHalfUp((Int128)amount * rate, 10_000 + rate);
                }
                else
                {
                    cgst = sgst = DivideHalfUp((Int128)amount * rate, 2 * (10_000 + rate));
                }

                taxable = amount - cgst - sgst - igst;
            }
            else
            {
                taxable = amount;
                if (input.Interstate)
                {
                    igst = DivideHalfUp((Int128)amount * rate, 10_000);
                }
                else
                {
                    cgst = sgst = DivideHalfUp((Int128)amount * rate, 20_000);
                }
            }

            results.Add(new BillLineResult(
                Rupees(gross[i]), Rupees(discount[i]), Rupees(shares[i]), Rupees(taxable), rate / 100m,
                Rupees(cgst), Rupees(sgst), Rupees(igst), Rupees(taxable + cgst + sgst + igst)));
        }

        var total = results.Sum(r => Paise(r.LineTotal));
        var roundOff = input.RoundOff ? (DivideHalfUp(total, 100) * 100) - total : 0;
        var summary = results.GroupBy(r => r.TaxRate).OrderBy(g => g.Key)
            .Select(g => new BillTaxRow(g.Key, g.Sum(r => r.Taxable), g.Sum(r => r.Cgst), g.Sum(r => r.Sgst), g.Sum(r => r.Igst)))
            .ToList();
        return new BillResult(
            results,
            Rupees(gross.Sum()),
            Rupees(discount.Sum()),
            Rupees(invoiceDiscount),
            results.Sum(r => r.Taxable),
            results.Sum(r => r.Cgst),
            results.Sum(r => r.Sgst),
            results.Sum(r => r.Igst),
            Rupees(roundOff),
            Rupees(total + roundOff),
            summary);
    }

    /// <summary>Splits <paramref name="amount"/> over the weights pro-rata, half-up; the last non-zero line takes the remainder.</summary>
    private static long[] Share(long amount, long[] weights)
    {
        var shares = new long[weights.Length];
        var totalWeight = weights.Sum();
        if (amount == 0)
        {
            return shares;
        }

        if (amount < 0 || amount > totalWeight)
        {
            throw new ArgumentException("The bill discount is more than the bill amount.", nameof(amount));
        }

        var last = Array.FindLastIndex(weights, w => w > 0);
        long given = 0;
        for (var i = 0; i < weights.Length; i++)
        {
            if (i == last)
            {
                shares[i] = amount - given;
                break;
            }

            shares[i] = DivideHalfUp((Int128)amount * weights[i], totalWeight);
            given += shares[i];
        }

        return shares;
    }

    /// <summary>a / b rounded half-up, for a ≥ 0 and b &gt; 0.</summary>
    private static long DivideHalfUp(Int128 a, Int128 b) => (long)(((2 * a) + b) / (2 * b));

    private static long Paise(decimal rupees) => Scaled(rupees, 100);

    private static long Milli(decimal quantity) => Scaled(quantity, 1000);

    private static long Hundredths(decimal value) => Scaled(value, 100);

    private static long Scaled(decimal value, int scale)
    {
        var scaled = value * scale;
        if (scaled != decimal.Truncate(scaled))
        {
            throw new ArgumentException($"{value} has more decimals than allowed.", nameof(value));
        }

        return (long)scaled;
    }

    private static decimal Rupees(long paise) => paise / 100m;
}
