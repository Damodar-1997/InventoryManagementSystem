using Inventory.Application.Abstractions;
using Inventory.Domain.Authorization;
using Inventory.Infrastructure.Persistence;
using Inventory.Shared;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace Inventory.Infrastructure.Identity;

/// <summary>
/// Section <c>Bootstrap:SuperAdmin</c>, from environment variables or a secret store only
/// (e.g. <c>Bootstrap__SuperAdmin__Password</c>), never from a committed appsettings file.
/// </summary>
public sealed class SuperAdminBootstrapOptions
{
    public const string SectionName = "Bootstrap:SuperAdmin";

    public string? UserName { get; set; }

    public string? Email { get; set; }

    public string? Password { get; set; }

    public string FullName { get; set; } = "Super Admin";
}

/// <summary>
/// Creates the first Super Admin when none exists. The account must change the bootstrap password and enrol in
/// two-factor at first sign-in. Does nothing once a Super Admin exists, so the env secret can be removed afterwards.
/// </summary>
internal sealed partial class SuperAdminSeeder(
    InventoryDbContext db,
    UserManager<AppUser> users,
    SuperAdminBootstrapOptions options,
    IAuditTrail audit,
    IClock clock,
    ILogger<SuperAdminSeeder> logger) : IStartupSeeder
{
    public async Task SeedAsync(CancellationToken cancellationToken)
    {
        var role = await db.Roles.FirstAsync(r => r.TenantId == null && r.Code == SystemRoles.SuperAdmin, cancellationToken).ConfigureAwait(false);
        var exists = await db.UserRoles.AnyAsync(ur => ur.RoleId == role.Id, cancellationToken).ConfigureAwait(false);
        if (exists)
        {
            return;
        }

        if (string.IsNullOrWhiteSpace(options.UserName) || string.IsNullOrWhiteSpace(options.Password))
        {
            LogNoBootstrap(logger);
            return;
        }

        var now = clock.UtcNow;
        var user = new AppUser
        {
            Id = Ids.New(now),
            UserName = options.UserName.Trim(),
            Email = string.IsNullOrWhiteSpace(options.Email) ? null : options.Email.Trim(),
            FullName = options.FullName,
            TenantId = null,
            IsActive = true,
            MustChangePassword = true,
            CreatedAt = now,
        };

        var created = await users.CreateAsync(user, options.Password).ConfigureAwait(false);
        if (!created.Succeeded)
        {
            throw new InvalidOperationException(
                "Bootstrap:SuperAdmin could not be created: " + string.Join("; ", created.Errors.Select(e => e.Description)));
        }

        db.UserRoles.Add(new IdentityUserRole<Guid> { UserId = user.Id, RoleId = role.Id });
        audit.Record(AuditActions.UserCreated, "user", user.Id, newValues: new { user.UserName, role = SystemRoles.SuperAdmin, source = "bootstrap" });
        await db.SaveChangesAsync(cancellationToken).ConfigureAwait(false);
        LogCreated(logger, user.UserName);
    }

    [LoggerMessage(Level = LogLevel.Warning, Message = "No Super Admin exists and Bootstrap:SuperAdmin is not configured; nobody can manage tenants yet")]
    private static partial void LogNoBootstrap(ILogger logger);

    [LoggerMessage(Level = LogLevel.Information, Message = "Bootstrap Super Admin {UserName} created; password change and two-factor enrolment are required at first sign-in")]
    private static partial void LogCreated(ILogger logger, string userName);
}
