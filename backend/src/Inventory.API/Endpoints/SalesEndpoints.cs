using Inventory.API.Infrastructure;
using Inventory.API.Security;
using Inventory.Application.Billing;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;
using Microsoft.AspNetCore.Mvc;

namespace Inventory.API.Endpoints;

/// <summary>
/// Sales and billing (Phase 5 part A): customers and their ledger (CUSTOMERS), the billing screen, invoices,
/// cancellation and payment collection (SALES). Prices, discounts, credit and stock are all checked again on the server.
/// </summary>
internal static class SalesEndpoints
{
    public static RouteGroupBuilder MapSalesEndpoints(this RouteGroupBuilder api)
    {
        MapCustomers(api.MapGroup("/customers").WithTags("Customers").RequireFeature(FeatureCodes.Customers));
        var sales = api.MapGroup("/sales").WithTags("Sales").RequireFeature(FeatureCodes.Sales);
        MapBilling(sales);
        MapInvoices(sales);
        MapPayments(sales);
        return api;
    }

    private static void MapCustomers(RouteGroupBuilder customers)
    {
        customers.MapGet("/", async ([AsParameters] CustomerListQuery query, ICustomerService service, CancellationToken ct) =>
                TypedResults.Ok(await service.ListAsync(query, ct)))
            .RequirePermission(PermissionCodes.CustomersView);

        customers.MapGet("/lookup", async (string? q, ICustomerService service, CancellationToken ct) => TypedResults.Ok(await service.LookupAsync(q, ct)))
            .RequirePermission(PermissionCodes.SalesInvoiceCreate)
            .WithSummary("Up to 10 active customers by name, phone, code or GSTIN, for the billing screen.");

        customers.MapGet("/{id:guid}", async (Guid id, ICustomerService service, CancellationToken ct) => (await service.GetAsync(id, ct)).ToHttp())
            .RequirePermission(PermissionCodes.CustomersView);

        customers.MapPost("/", async (CustomerRequest body, ICustomerService service, CancellationToken ct) =>
            {
                var result = await service.CreateAsync(body, ct);
                return result.IsFailure ? ResultHttp.Problem(result.Error!) : Results.Created($"/api/v1/customers/{result.Value!.Id}", result.Value);
            })
            .RequirePermission(PermissionCodes.CustomersManage)
            .WithSummary("Add a customer. A credit limit needs customers.credit_limit.manage.");

        customers.MapPut("/{id:guid}", async (Guid id, CustomerRequest body, ICustomerService service, CancellationToken ct) =>
                (await service.UpdateAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.CustomersManage);

        customers.MapGet("/{id:guid}/ledger", async (Guid id, [AsParameters] LedgerQuery query, ICustomerService service, CancellationToken ct) =>
                (await service.LedgerAsync(id, query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.CustomersView)
            .WithSummary("The customer's account: invoices, receipts, cancellations and refunds, newest first, with running balance.");
    }

    private static void MapBilling(RouteGroupBuilder sales)
    {
        sales.MapGet("/billing/setup", async (IInvoiceService service, CancellationToken ct) => (await service.SetupAsync(ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesInvoiceCreate)
            .WithSummary("Warehouses, payment methods, tax mode, settings and what the user may do on the billing screen.");

        sales.MapGet("/billing/products", async ([AsParameters] SaleProductQuery query, IInvoiceService service, CancellationToken ct) =>
                (await service.FindProductsAsync(query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesInvoiceCreate)
            .WithSummary("Products by barcode (exact), name or SKU; or, with browse=true and no search, the products of a category (or all), by name. With prices per unit and stock in the warehouse.");

        sales.MapGet("/settings", async (IInvoiceService service, CancellationToken ct) => (await service.GetSettingsAsync(ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesView);

        sales.MapPut("/settings", async (SalesSettings body, IInvoiceService service, CancellationToken ct) =>
                (await service.UpdateSettingsAsync(body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SettingsManage)
            .WithSummary("Round-off to the rupee, the discount limit without approval, and free price editing.");
    }

    private static void MapInvoices(RouteGroupBuilder sales)
    {
        var invoices = sales.MapGroup("/invoices");

        invoices.MapGet("/", async ([AsParameters] InvoiceListQuery query, IInvoiceService service, CancellationToken ct) =>
                (await service.ListAsync(query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesView);

        invoices.MapGet("/{id:guid}", async (Guid id, IInvoiceService service, CancellationToken ct) => (await service.GetAsync(id, reprint: false, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesView);

        invoices.MapGet("/{id:guid}/print", async (Guid id, IInvoiceService service, CancellationToken ct) => (await service.GetAsync(id, reprint: true, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesInvoiceReprint)
            .WithSummary("The invoice for printing again; each reprint is audited.");

        invoices.MapPost("/", async (CreateInvoiceRequest body, IInvoiceService service, CancellationToken ct) =>
            {
                var result = await service.CreateAsync(body, ct);
                if (result.IsFailure)
                {
                    return ResultHttp.Problem(result.Error!);
                }

                var view = result.Value!.Invoice;
                return result.Value.Created ? Results.Created($"/api/v1/sales/invoices/{view.Id}", view) : Results.Ok(view);
            })
            .RequirePermission(PermissionCodes.SalesInvoiceCreate)
            .WithSummary("Save a bill: totals, stock, payments and the customer's account in one transaction. Safe to retry with the same clientTransactionId.");

        invoices.MapPost("/{id:guid}/cancel", async (Guid id, CancelInvoiceRequest body, IInvoiceService service, CancellationToken ct) =>
                (await service.CancelAsync(id, body, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesInvoiceCancel)
            .WithSummary("Cancel an invoice of this month: stock comes back, payments become customer credit or are refunded. Nothing is deleted.");
    }

    private static void MapPayments(RouteGroupBuilder sales)
    {
        var payments = sales.MapGroup("/payments");

        payments.MapGet("/", async ([AsParameters] PaymentListQuery query, IPaymentService service, CancellationToken ct) =>
                (await service.ListAsync(query, ct)).ToHttp())
            .RequirePermission(PermissionCodes.SalesView);

        payments.MapPost("/", async (CollectPaymentRequest body, IPaymentService service, CancellationToken ct) =>
            {
                var result = await service.CollectAsync(body, ct);
                if (result.IsFailure)
                {
                    return ResultHttp.Problem(result.Error!);
                }

                return result.Value!.Created ? Results.Created($"/api/v1/sales/payments/{result.Value.Payment.Id}", result.Value) : Results.Ok(result.Value);
            })
            .RequirePermission(PermissionCodes.SalesPaymentCollect)
            .WithSummary("Receive money from a customer: applied to one invoice or the oldest dues; the rest is an advance.");
    }
}
