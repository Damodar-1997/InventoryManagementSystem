using System.Net.Mail;
using Inventory.Application.Abstractions;
using Inventory.Application.Authorization;
using Inventory.Application.Billing;
using Inventory.Domain.Authorization;
using Inventory.Domain.Billing;
using Inventory.Domain.Tax;
using Inventory.Infrastructure.Persistence;
using Inventory.Infrastructure.Stock;
using Inventory.Shared;
using Inventory.Shared.Paging;
using Inventory.Shared.Results;
using Microsoft.EntityFrameworkCore;

namespace Inventory.Infrastructure.Billing;

/// <summary>
/// Customers and their ledger. Customers are deactivated, never deleted. The balance moves only through ledger
/// entries (opening balance, invoices, receipts, cancellations, refunds), written in the same transaction.
/// </summary>
internal sealed class CustomerService(
    InventoryDbContext db,
    IPermissionService permissions,
    TenantTime time,
    IAuditTrail audit,
    ITenantContext context,
    IClock clock) : ICustomerService
{
    private const int LookupLimit = 10;

    public async Task<PagedResult<CustomerListItem>> ListAsync(CustomerListQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var page = new PageRequest(query.Page, query.PageSize);
        var customers = Search(db.Customers.AsNoTracking(), query.Q);
        customers = query.Status?.Trim().ToLowerInvariant() switch
        {
            "inactive" => customers.Where(c => !c.IsActive),
            "all" => customers,
            _ => customers.Where(c => c.IsActive),
        };
        if (query.Due == true)
        {
            customers = customers.Where(c => c.CurrentBalance > 0);
        }

        var total = await customers.CountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await customers.OrderBy(c => c.Name).ThenBy(c => c.Id).Skip(page.Skip).Take(page.PageSize)
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var items = rows.Select(c => new CustomerListItem(
            c.Id, c.Code, c.Name, c.Phone, c.Gstin, BillingNames.Of(c.CustomerType), c.CreditLimit, c.CurrentBalance, c.IsActive)).ToList();
        return new PagedResult<CustomerListItem>(items, page.Page, page.PageSize, total);
    }

    public async Task<IReadOnlyList<CustomerPick>> LookupAsync(string? q, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(q))
        {
            return [];
        }

        var rows = await Search(db.Customers.AsNoTracking().Where(c => c.IsActive), q)
            .OrderBy(c => c.Name).Take(LookupLimit).ToListAsync(cancellationToken).ConfigureAwait(false);
        var credit = await UnusedCreditAsync(rows.Select(r => r.Id).ToList(), cancellationToken).ConfigureAwait(false);
        return rows.Select(c => new CustomerPick(c.Id, c.Name, c.Phone, c.Gstin, c.StateCode, c.CurrentBalance, c.CreditAvailable, credit.GetValueOrDefault(c.Id))).ToList();
    }

    public async Task<Result<CustomerView>> GetAsync(Guid id, CancellationToken cancellationToken)
    {
        var customer = await db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id, cancellationToken).ConfigureAwait(false);
        return customer is null ? Error.NotFound("The customer") : await ViewAsync(customer, cancellationToken).ConfigureAwait(false);
    }

    public Task<Result<CustomerView>> CreateAsync(CustomerRequest request, CancellationToken cancellationToken) =>
        CreateCoreAsync(request, null, cancellationToken);

    /// <summary>
    /// A customer added on a phone offline (docs/design/05 §2): it keeps the id the phone gave it, so the phone's
    /// offline bills can name it. Sent again, the customer already saved is returned. No opening balance offline.
    /// </summary>
    public async Task<Result<(CustomerView Customer, bool Created)>> CreateOfflineAsync(CustomerRequest request, Guid id, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        if (await db.Customers.AsNoTracking().AnyAsync(c => c.Id == id, cancellationToken).ConfigureAwait(false))
        {
            var existing = await GetAsync(id, cancellationToken).ConfigureAwait(false);
            return existing.IsFailure ? existing.Error! : (existing.Value!, false);
        }

        var created = await CreateCoreAsync(request with { OpeningBalance = null }, id, cancellationToken).ConfigureAwait(false);
        return created.IsFailure ? created.Error! : (created.Value!, true);
    }

    private async Task<Result<CustomerView>> CreateCoreAsync(CustomerRequest request, Guid? id, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var errors = new FieldErrors();
        var details = Validate(request, errors);
        var opening = request.OpeningBalance ?? 0;
        errors.AddIf(Math.Abs(opening) > Customer.MaxAmount || decimal.Round(opening, 2) != opening, "openingBalance", "Enter an amount with at most 2 decimals.");
        var limit = await ValidateLimitAsync(request.CreditLimit, null, errors, cancellationToken).ConfigureAwait(false);
        if (limit.IsFailure)
        {
            return limit.Error!;
        }

        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var now = clock.UtcNow;
        var customer = Customer.Create(details!, limit.Value, now, id);
        db.Customers.Add(customer);
        if (opening != 0)
        {
            // The opening balance is the first ledger entry, so the ledger always adds up to the balance.
            db.PartyLedger.Add(PartyLedgerEntry.ForCustomer(
                customer, LedgerEntryTypes.Opening, Math.Max(opening, 0), Math.Max(-opening, 0), "customer", customer.Id, null,
                "Opening balance", context.UserId, now));
            customer.SetOpeningBalance(opening);
        }

        audit.Record(AuditActions.CustomerCreated, "customer", customer.Id, newValues: Snapshot(customer));
        return await SaveAsync(customer, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<CustomerView>> UpdateAsync(Guid id, CustomerRequest request, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(request);
        var customer = await db.Customers.FirstOrDefaultAsync(c => c.Id == id, cancellationToken).ConfigureAwait(false);
        if (customer is null)
        {
            return Error.NotFound("The customer");
        }

        var errors = new FieldErrors();
        errors.AddIf(request.Version is null, "version", "Reload the customer and try again.");
        var details = Validate(request, errors);
        errors.AddIf(request.OpeningBalance is { } ob && ob != customer.OpeningBalance, "openingBalance", "The opening balance cannot change after the customer is created.");
        var limit = await ValidateLimitAsync(request.CreditLimit, customer, errors, cancellationToken).ConfigureAwait(false);
        if (limit.IsFailure)
        {
            return limit.Error!;
        }

        if (!errors.IsEmpty)
        {
            return errors.ToError();
        }

        var before = Snapshot(customer);
        customer.Apply(details!);
        customer.SetCreditLimit(limit.Value);
        customer.SetActive(request.IsActive ?? customer.IsActive);
        db.Entry(customer).Property(c => c.Version).OriginalValue = request.Version!.Value;
        audit.Record(AuditActions.CustomerUpdated, "customer", id, before, Snapshot(customer));
        return await SaveAsync(customer, cancellationToken).ConfigureAwait(false);
    }

    public async Task<Result<CustomerLedgerView>> LedgerAsync(Guid id, LedgerQuery query, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(query);
        var customer = await db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id, cancellationToken).ConfigureAwait(false);
        if (customer is null)
        {
            return Error.NotFound("The customer");
        }

        var page = new PageRequest(query.Page, query.PageSize);
        var entries = db.PartyLedger.AsNoTracking().Where(e => e.CustomerId == id);
        if (query.From is { } from)
        {
            var start = await time.StartOfDayAsync(from, cancellationToken).ConfigureAwait(false);
            entries = entries.Where(e => e.EntryDate >= start);
        }

        if (query.To is { } to)
        {
            var end = await time.StartOfDayAsync(to.AddDays(1), cancellationToken).ConfigureAwait(false);
            entries = entries.Where(e => e.EntryDate < end);
        }

        var total = await entries.CountAsync(cancellationToken).ConfigureAwait(false);
        var rows = await entries.OrderByDescending(e => e.EntryDate).ThenByDescending(e => e.Id).Skip(page.Skip).Take(page.PageSize)
            .Select(e => new LedgerEntryView(e.Id, e.EntryDate, e.EntryType, e.Debit, e.Credit, e.BalanceAfter, e.ReferenceType, e.ReferenceId, e.ReferenceNo, e.Narration))
            .ToListAsync(cancellationToken).ConfigureAwait(false);
        var view = await ViewAsync(customer, cancellationToken).ConfigureAwait(false);
        return new CustomerLedgerView(view, new PagedResult<LedgerEntryView>(rows, page.Page, page.PageSize, total));
    }

    /// <summary>Unused credit per customer: received money not yet applied to any invoice.</summary>
    internal async Task<Dictionary<Guid, decimal>> UnusedCreditAsync(IReadOnlyList<Guid> customerIds, CancellationToken ct) =>
        await db.SalesPayments.AsNoTracking()
            .Where(p => p.CustomerId != null && customerIds.Contains(p.CustomerId.Value) && p.UnallocatedAmount > 0)
            .GroupBy(p => p.CustomerId!.Value)
            .Select(g => new { g.Key, Amount = g.Sum(p => p.UnallocatedAmount) })
            .ToDictionaryAsync(x => x.Key, x => x.Amount, ct).ConfigureAwait(false);

    private async Task<CustomerView> ViewAsync(Customer c, CancellationToken ct)
    {
        var credit = await UnusedCreditAsync([c.Id], ct).ConfigureAwait(false);
        return new CustomerView(
            c.Id, c.Code, c.Name, c.Phone, c.Email, c.Gstin, c.StateCode, c.AddressLine1, c.AddressLine2, c.City, c.PostalCode,
            BillingNames.Of(c.CustomerType), c.CreditLimit, c.OpeningBalance, c.CurrentBalance, c.CreditAvailable, credit.GetValueOrDefault(c.Id),
            c.IsActive, c.Version);
    }

    private static IQueryable<Customer> Search(IQueryable<Customer> customers, string? q)
    {
        var term = q?.Trim();
        if (string.IsNullOrEmpty(term))
        {
            return customers;
        }

        var pattern = "%" + term.Replace("\\", "\\\\", StringComparison.Ordinal).Replace("%", "\\%", StringComparison.Ordinal).Replace("_", "\\_", StringComparison.Ordinal) + "%";
        return customers.Where(c => EF.Functions.ILike(c.Name, pattern, "\\") || (c.Phone != null && EF.Functions.ILike(c.Phone, pattern, "\\"))
            || (c.Code != null && EF.Functions.ILike(c.Code, pattern, "\\")) || (c.Gstin != null && EF.Functions.ILike(c.Gstin, pattern, "\\")));
    }

    private static CustomerDetails? Validate(CustomerRequest r, FieldErrors errors)
    {
        var name = r.Name?.Trim();
        errors.AddIf(string.IsNullOrEmpty(name), "name", "Enter the customer's name.");
        errors.AddIf(name?.Length > Customer.NameMaxLength, "name", $"Use at most {Customer.NameMaxLength} characters.");
        var code = Clean(r.Code)?.ToUpperInvariant();
        errors.AddIf(code?.Length > Customer.CodeMaxLength, "code", $"Use at most {Customer.CodeMaxLength} characters.");
        var phone = Clean(r.Phone)?.Replace(" ", "", StringComparison.Ordinal).Replace("-", "", StringComparison.Ordinal);
        errors.AddIf(phone is not null && !IsPhone(phone), "phone", "Enter a phone number of 10 to 15 digits.");
        var email = Clean(r.Email);
        errors.AddIf(email is not null && (email.Length > 254 || !MailAddress.TryCreate(email, out _)), "email", "Enter a valid email address.");

        // Normalize returns null for an invalid number, so a typed but wrong GSTIN is an error, not "no GSTIN".
        var gstin = Gstin.Normalize(r.Gstin);
        errors.AddIf(!string.IsNullOrWhiteSpace(r.Gstin) && gstin is null, "gstin", "This GSTIN is not valid. Check the 15 characters.");
        var state = Clean(r.StateCode);
        errors.AddIf(state is not null && !GstStates.IsValid(state), "stateCode", "Choose a state.");
        if (gstin is not null)
        {
            var fromGstin = Gstin.StateCode(gstin);
            errors.AddIf(state is not null && state != fromGstin, "stateCode", "The state does not match the GSTIN.");
            state = fromGstin;
        }

        CustomerType? type = r.CustomerType is null ? CustomerType.Retail : BillingNames.CustomerTypeOf(r.CustomerType);
        errors.AddIf(type is null, "customerType", "Choose retail, wholesale or business.");
        var address1 = Clean(r.AddressLine1);
        var address2 = Clean(r.AddressLine2);
        errors.AddIf(address1?.Length > Customer.AddressMaxLength, "addressLine1", $"Use at most {Customer.AddressMaxLength} characters.");
        errors.AddIf(address2?.Length > Customer.AddressMaxLength, "addressLine2", $"Use at most {Customer.AddressMaxLength} characters.");
        var city = Clean(r.City);
        errors.AddIf(city?.Length > 100, "city", "Use at most 100 characters.");
        var pin = Clean(r.PostalCode);
        errors.AddIf(pin is not null && (pin.Length != 6 || !pin.All(char.IsAsciiDigit)), "postalCode", "A PIN code is 6 digits.");

        return errors.IsEmpty ? new CustomerDetails(code, name!, phone, email, gstin, state, address1, address2, city, pin, type!.Value) : null;
    }

    private async Task<Result<decimal?>> ValidateLimitAsync(decimal? limit, Customer? existing, FieldErrors errors, CancellationToken ct)
    {
        var normalized = limit is 0 ? null : limit;
        if (normalized == existing?.CreditLimit)
        {
            return normalized;
        }

        var allowed = await permissions.EnsureAsync(PermissionCodes.CustomersCreditLimitManage, ct).ConfigureAwait(false);
        if (allowed.IsFailure)
        {
            return allowed.Error!;
        }

        errors.AddIf(normalized is < 0 or > Customer.MaxAmount || (normalized is { } l && decimal.Round(l, 2) != l), "creditLimit", "Enter an amount of zero or more, with at most 2 decimals.");
        return normalized;
    }

    private async Task<Result<CustomerView>> SaveAsync(Customer customer, CancellationToken ct)
    {
        try
        {
            await db.SaveChangesAsync(ct).ConfigureAwait(false);
        }
        catch (DbUpdateConcurrencyException)
        {
            return Error.Conflict(ErrorCodes.ConcurrentEdit, "Someone else changed this customer after you opened it. Reload it and make your change again.");
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("ux_customers_code"))
        {
            return FieldErrors.For("code", "Another customer already has this code.");
        }
        catch (DbUpdateException ex) when (ex.IsUniqueViolation("customers_pkey") || ex.IsUniqueViolation("pk_customers"))
        {
            db.ChangeTracker.Clear();
            return FieldErrors.For("id", "This customer id is already used.");
        }

        db.ChangeTracker.Clear();
        return await GetAsync(customer.Id, ct).ConfigureAwait(false);
    }

    private static object Snapshot(Customer c) => new { c.Code, c.Name, c.Phone, c.Gstin, c.StateCode, Type = BillingNames.Of(c.CustomerType), c.CreditLimit, c.IsActive };

    private static bool IsPhone(string phone)
    {
        var digits = phone.StartsWith('+') ? phone[1..] : phone;
        return digits.Length is >= 10 and <= 15 && digits.All(char.IsAsciiDigit);
    }

    private static string? Clean(string? value) => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
