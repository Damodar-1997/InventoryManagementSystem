using System.Globalization;
using System.Text;
using Inventory.Domain.Billing;
using Inventory.Domain.Catalog;
using Inventory.Domain.Stock;
using Inventory.Domain.Tenancy;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;

namespace Inventory.Infrastructure.Persistence.Configurations;

// Sales and finance schemas (docs/design/02, docs/design/04 §3, ADR 0007). Composite (tenant_id, id) foreign keys
// everywhere, so an invoice can never point at another business's customer, product or payment.

/// <summary>Enums stored as snake_case text ("TaxInvoice" ↔ "tax_invoice"), matching the CHECK constraints.</summary>
internal static class SnakeCase
{
    public static string Of(string name)
    {
        var text = new StringBuilder(name.Length + 4);
        foreach (var c in name)
        {
            if (char.IsUpper(c) && text.Length > 0)
            {
                text.Append('_');
            }

            text.Append(char.ToLowerInvariant(c));
        }

        return text.ToString();
    }

    public static string Values<TEnum>()
        where TEnum : struct, Enum =>
        string.Join(",", Enum.GetNames<TEnum>().Select(n => $"'{Of(n)}'"));

    public static PropertyBuilder<TEnum> HasSnakeCase<TEnum>(this PropertyBuilder<TEnum> property)
        where TEnum : struct, Enum =>
        property.HasMaxLength(20).HasConversion(new ValueConverter<TEnum, string>(v => ToDb(v), v => FromDb<TEnum>(v)));

    public static string ToDb<TEnum>(TEnum value)
        where TEnum : struct, Enum => Of(value.ToString());

    public static TEnum FromDb<TEnum>(string value)
        where TEnum : struct, Enum =>
        Enum.Parse<TEnum>(string.Concat(value.Split('_').Select(p => p.Length == 0 ? p : char.ToUpper(p[0], CultureInfo.InvariantCulture) + p[1..])));
}

internal sealed class CustomerConfiguration : IEntityTypeConfiguration<Customer>
{
    public void Configure(EntityTypeBuilder<Customer> b)
    {
        b.ToTable("customers", Schemas.Sales, t =>
        {
            t.HasCheckConstraint("ck_customers_type", $"customer_type IN ({SnakeCase.Values<CustomerType>()})");
            t.HasCheckConstraint("ck_customers_credit_limit", "credit_limit IS NULL OR credit_limit >= 0");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.Code }).IsUnique().HasFilter("code IS NOT NULL").HasDatabaseName("ux_customers_code");
        b.HasIndex(x => new { x.TenantId, x.Phone }).HasDatabaseName("ix_customers_phone");
        b.HasIndex(x => new { x.TenantId, x.Name }).HasDatabaseName("ix_customers_name");
        b.Property(x => x.Code).HasMaxLength(Customer.CodeMaxLength);
        b.Property(x => x.Name).HasMaxLength(Customer.NameMaxLength);
        b.Property(x => x.Phone).HasMaxLength(20);
        b.Property(x => x.Email).HasMaxLength(254);
        b.Property(x => x.Gstin).HasMaxLength(15);
        b.Property(x => x.StateCode).HasMaxLength(2);
        b.Property(x => x.AddressLine1).HasMaxLength(Customer.AddressMaxLength);
        b.Property(x => x.AddressLine2).HasMaxLength(Customer.AddressMaxLength);
        b.Property(x => x.City).HasMaxLength(100);
        b.Property(x => x.PostalCode).HasMaxLength(10);
        b.Property(x => x.CustomerType).HasSnakeCase();
        b.Property(x => x.CreditLimit).HasPrecision(18, 2);
        b.Property(x => x.OpeningBalance).HasPrecision(18, 2);
        b.Property(x => x.CurrentBalance).HasPrecision(18, 2);
        b.Property(x => x.Version).IsRowVersion();
        b.Ignore(x => x.AddressText);
        b.Ignore(x => x.CreditAvailable);
    }
}

internal sealed class MoneyAccountConfiguration : IEntityTypeConfiguration<MoneyAccount>
{
    public void Configure(EntityTypeBuilder<MoneyAccount> b)
    {
        b.ToTable("money_accounts", Schemas.Finance, t =>
            t.HasCheckConstraint("ck_money_accounts_type", $"account_type IN ({SnakeCase.Values<MoneyAccountType>()})"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.Name }).IsUnique().HasDatabaseName("ux_money_accounts_name");
        b.Property(x => x.AccountType).HasSnakeCase();
        b.Property(x => x.Name).HasMaxLength(100);
        b.Property(x => x.OpeningBalance).HasPrecision(18, 2);
        b.Property(x => x.CurrentBalance).HasPrecision(18, 2);
        b.HasOne<Branch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BranchId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class PaymentMethodConfiguration : IEntityTypeConfiguration<PaymentMethod>
{
    public void Configure(EntityTypeBuilder<PaymentMethod> b)
    {
        b.ToTable("payment_methods", Schemas.Finance, t =>
            t.HasCheckConstraint("ck_payment_methods_type", $"method_type IN ({SnakeCase.Values<PaymentMethodType>()})"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.Code }).IsUnique().HasDatabaseName("ux_payment_methods_code");
        b.Property(x => x.Code).HasMaxLength(20);
        b.Property(x => x.Name).HasMaxLength(50);
        b.Property(x => x.MethodType).HasSnakeCase();
        b.HasOne<MoneyAccount>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.DefaultAccountId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class PaymentTransactionConfiguration : IEntityTypeConfiguration<PaymentTransaction>
{
    public void Configure(EntityTypeBuilder<PaymentTransaction> b)
    {
        b.ToTable("payment_transactions", Schemas.Finance, t =>
        {
            t.HasCheckConstraint("ck_payment_transactions_direction", "direction IN ('in','out')");
            t.HasCheckConstraint("ck_payment_transactions_amount", "amount > 0");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.AccountId, x.OccurredAt }).HasDatabaseName("ix_payment_txn_account_time");
        b.HasIndex(x => new { x.TenantId, x.ReferenceType, x.ReferenceId }).HasDatabaseName("ix_payment_txn_reference");
        b.HasIndex(x => new { x.TenantId, x.ReversalOfId }).IsUnique().HasFilter("reversal_of_id IS NOT NULL")
            .HasDatabaseName("ux_payment_txn_reversal");
        b.Property(x => x.Direction).HasMaxLength(3);
        b.Property(x => x.Amount).HasPrecision(18, 2);
        b.Property(x => x.Category).HasMaxLength(30);
        b.Property(x => x.ReferenceType).HasMaxLength(30);
        b.Property(x => x.ReferenceNo).HasMaxLength(30);
        b.Property(x => x.Notes).HasMaxLength(300);
        b.HasOne<MoneyAccount>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.AccountId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<PaymentMethod>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.PaymentMethodId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<PaymentTransaction>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ReversalOfId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class PartyLedgerEntryConfiguration : IEntityTypeConfiguration<PartyLedgerEntry>
{
    public void Configure(EntityTypeBuilder<PartyLedgerEntry> b)
    {
        b.ToTable("party_ledger_entries", Schemas.Finance, t =>
        {
            t.HasCheckConstraint("ck_party_ledger_one_side", "(debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)");
            t.HasCheckConstraint("ck_party_ledger_party", "(customer_id IS NULL) <> (supplier_id IS NULL)");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.TenantId, x.CustomerId, x.EntryDate }).HasFilter("customer_id IS NOT NULL").HasDatabaseName("ix_party_ledger_customer");
        b.HasIndex(x => new { x.TenantId, x.ReferenceType, x.ReferenceId }).HasDatabaseName("ix_party_ledger_reference");
        b.Property(x => x.EntryType).HasMaxLength(30);
        b.Property(x => x.Debit).HasPrecision(18, 2);
        b.Property(x => x.Credit).HasPrecision(18, 2);
        b.Property(x => x.BalanceAfter).HasPrecision(18, 2);
        b.Property(x => x.ReferenceType).HasMaxLength(30);
        b.Property(x => x.ReferenceNo).HasMaxLength(30);
        b.Property(x => x.Narration).HasMaxLength(300);
        b.HasOne<Customer>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.CustomerId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class SalesInvoiceConfiguration : IEntityTypeConfiguration<SalesInvoice>
{
    public void Configure(EntityTypeBuilder<SalesInvoice> b)
    {
        b.ToTable("sales_invoices", Schemas.Sales, t =>
        {
            t.HasCheckConstraint("ck_sales_invoices_type", $"invoice_type IN ({SnakeCase.Values<InvoiceType>()})");
            t.HasCheckConstraint("ck_sales_invoices_status", $"status IN ({SnakeCase.Values<InvoiceStatus>()})");
            t.HasCheckConstraint("ck_sales_invoices_payment_status", $"payment_status IN ({SnakeCase.Values<PaymentStatus>()})");
            t.HasCheckConstraint("ck_sales_invoices_amounts", "grand_total >= 0 AND amount_paid >= 0 AND amount_credited >= 0");
            t.HasCheckConstraint("ck_sales_invoices_due", "amount_due >= 0 AND (status = 'cancelled' OR amount_due = grand_total - amount_paid - amount_credited)");
            t.HasCheckConstraint("ck_sales_invoices_cancel", "(status = 'cancelled') = (cancelled_at IS NOT NULL)");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.FiscalYear, x.InvoiceNo }).IsUnique().HasDatabaseName("ux_sales_invoices_no");
        b.HasIndex(x => new { x.TenantId, x.ClientTransactionId }).IsUnique().HasDatabaseName("ux_sales_invoices_client_txn");
        b.HasIndex(x => new { x.TenantId, x.InvoiceDate }).HasDatabaseName("ix_sales_invoices_date");
        b.HasIndex(x => new { x.TenantId, x.CustomerId, x.InvoiceDate }).HasFilter("customer_id IS NOT NULL").HasDatabaseName("ix_sales_invoices_customer");
        b.HasIndex(x => new { x.TenantId, x.CustomerId }).HasFilter("amount_due > 0 AND status = 'posted'").HasDatabaseName("ix_sales_invoices_due");
        b.HasOne<Inventory.Domain.Sync.Device>().WithMany().HasForeignKey(x => x.DeviceId).OnDelete(DeleteBehavior.Restrict);
        b.Property(x => x.InvoiceNo).HasMaxLength(16);
        b.Property(x => x.InvoiceType).HasSnakeCase();
        b.Property(x => x.Status).HasSnakeCase();
        b.Property(x => x.PaymentStatus).HasSnakeCase();
        b.Property(x => x.CustomerName).HasMaxLength(Customer.NameMaxLength);
        b.Property(x => x.CustomerPhone).HasMaxLength(20);
        b.Property(x => x.CustomerGstin).HasMaxLength(15);
        b.Property(x => x.BillingAddress).HasMaxLength(500);
        b.Property(x => x.PlaceOfSupply).HasMaxLength(2);
        foreach (var amount in new[] { nameof(SalesInvoice.Subtotal), nameof(SalesInvoice.ItemDiscountTotal), nameof(SalesInvoice.InvoiceDiscount), nameof(SalesInvoice.TaxableAmount), nameof(SalesInvoice.CgstAmount), nameof(SalesInvoice.SgstAmount), nameof(SalesInvoice.IgstAmount), nameof(SalesInvoice.RoundOff), nameof(SalesInvoice.GrandTotal), nameof(SalesInvoice.AmountPaid), nameof(SalesInvoice.AmountCredited), nameof(SalesInvoice.AmountDue), nameof(SalesInvoice.CostTotal) })
        {
            b.Property<decimal>(amount).HasPrecision(18, 2);
        }

        b.Property(x => x.Notes).HasMaxLength(SalesInvoice.NotesMaxLength);
        b.Property(x => x.CancelReason).HasMaxLength(SalesInvoice.CancelReasonMaxLength);
        b.Property(x => x.Version).IsRowVersion();
        b.HasOne<Branch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BranchId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Warehouse>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.WarehouseId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Customer>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.CustomerId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasMany(x => x.Items).WithOne()
            .HasForeignKey(x => new { x.TenantId, x.InvoiceId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.Navigation(x => x.Items).HasField("_items").UsePropertyAccessMode(PropertyAccessMode.Field);
    }
}

internal sealed class SalesInvoiceItemConfiguration : IEntityTypeConfiguration<SalesInvoiceItem>
{
    public void Configure(EntityTypeBuilder<SalesInvoiceItem> b)
    {
        b.ToTable("sales_invoice_items", Schemas.Sales, t =>
        {
            t.HasCheckConstraint("ck_sales_invoice_items_quantity", "quantity > 0 AND base_quantity > 0");
            t.HasCheckConstraint("ck_sales_invoice_items_returned", "qty_returned >= 0 AND qty_returned <= base_quantity");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.TenantId, x.InvoiceId, x.LineNo }).IsUnique().HasDatabaseName("ux_sales_invoice_items_line");
        b.HasIndex(x => new { x.TenantId, x.ProductId }).HasDatabaseName("ix_sales_invoice_items_product");
        b.Property(x => x.ProductName).HasMaxLength(ProductRules.NameMaxLength);
        b.Property(x => x.HsnCode).HasMaxLength(8);
        b.Property(x => x.ConversionFactor).HasPrecision(18, 6);
        b.Property(x => x.Quantity).HasPrecision(18, 3);
        b.Property(x => x.BaseQuantity).HasPrecision(18, 3);
        b.Property(x => x.QtyReturned).HasPrecision(18, 3).HasDefaultValue(0m);
        b.Property(x => x.Mrp).HasPrecision(18, 2);
        b.Property(x => x.ListPrice).HasPrecision(18, 2);
        b.Property(x => x.UnitPrice).HasPrecision(18, 2);
        b.Property(x => x.DiscountPercent).HasPrecision(5, 2);
        b.Property(x => x.GstRate).HasPrecision(5, 2);
        b.Property(x => x.UnitCost).HasPrecision(18, 4);
        foreach (var amount in new[] { nameof(SalesInvoiceItem.DiscountAmount), nameof(SalesInvoiceItem.InvoiceDiscountShare), nameof(SalesInvoiceItem.TaxableAmount), nameof(SalesInvoiceItem.CgstAmount), nameof(SalesInvoiceItem.SgstAmount), nameof(SalesInvoiceItem.IgstAmount), nameof(SalesInvoiceItem.LineTotal) })
        {
            b.Property<decimal>(amount).HasPrecision(18, 2);
        }

        b.HasOne<Product>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.ProductId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<UnitOfMeasure>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.UnitId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<ProductBatch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BatchId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}

internal sealed class SalesPaymentConfiguration : IEntityTypeConfiguration<SalesPayment>
{
    public void Configure(EntityTypeBuilder<SalesPayment> b)
    {
        b.ToTable("sales_payments", Schemas.Sales, t =>
        {
            t.HasCheckConstraint("ck_sales_payments_kind", $"payment_kind IN ({SnakeCase.Values<PaymentKind>()})");
            t.HasCheckConstraint("ck_sales_payments_amount", "amount > 0 AND unallocated_amount >= 0 AND unallocated_amount <= amount");
        });
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasAlternateKey(x => new { x.TenantId, x.Id });
        b.HasIndex(x => new { x.TenantId, x.ReceiptNo }).IsUnique().HasDatabaseName("ux_sales_payments_no");
        b.HasIndex(x => new { x.TenantId, x.ClientTransactionId }).IsUnique().HasDatabaseName("ux_sales_payments_client_txn");
        b.HasIndex(x => new { x.TenantId, x.CustomerId }).HasFilter("unallocated_amount > 0").HasDatabaseName("ix_sales_payments_credit");
        b.HasIndex(x => new { x.TenantId, x.PaymentDate }).HasDatabaseName("ix_sales_payments_date");
        b.Property(x => x.ReceiptNo).HasMaxLength(20);
        b.Property(x => x.PaymentKind).HasSnakeCase();
        b.Property(x => x.Amount).HasPrecision(18, 2);
        b.Property(x => x.UnallocatedAmount).HasPrecision(18, 2);
        b.Property(x => x.Reference).HasMaxLength(SalesPayment.ReferenceMaxLength);
        b.Property(x => x.Version).IsRowVersion();
        b.HasOne<Branch>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.BranchId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<Customer>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.CustomerId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<PaymentMethod>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.PaymentMethodId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<MoneyAccount>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.AccountId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasOne<SalesInvoice>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.RefundForInvoiceId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.HasMany(x => x.Allocations).WithOne()
            .HasForeignKey(x => new { x.TenantId, x.PaymentId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
        b.Navigation(x => x.Allocations).HasField("_allocations").UsePropertyAccessMode(PropertyAccessMode.Field);
    }
}

internal sealed class SalesPaymentAllocationConfiguration : IEntityTypeConfiguration<SalesPaymentAllocation>
{
    public void Configure(EntityTypeBuilder<SalesPaymentAllocation> b)
    {
        b.ToTable("sales_payment_allocations", Schemas.Sales, t => t.HasCheckConstraint("ck_sales_payment_allocations_amount", "amount > 0"));
        b.HasKey(x => x.Id);
        b.Property(x => x.Id).ValueGeneratedNever();
        b.HasIndex(x => new { x.TenantId, x.InvoiceId }).HasDatabaseName("ix_sales_payment_allocations_invoice");
        b.Property(x => x.Amount).HasPrecision(18, 2);
        b.Ignore(x => x.IsActive);
        b.HasOne<SalesInvoice>().WithMany()
            .HasForeignKey(x => new { x.TenantId, x.InvoiceId }).HasPrincipalKey(x => new { x.TenantId, x.Id })
            .OnDelete(DeleteBehavior.Restrict);
    }
}
