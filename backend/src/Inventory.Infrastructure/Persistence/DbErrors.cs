using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Inventory.Infrastructure.Persistence;

internal static class DbErrors
{
    /// <summary>True when the save failed on the named unique index or constraint (PostgreSQL 23505).</summary>
    public static bool IsUniqueViolation(this DbUpdateException exception, string constraintName) =>
        exception?.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } pg
        && string.Equals(pg.ConstraintName, constraintName, StringComparison.Ordinal);
}

/// <summary>Thrown inside a transaction to roll it back and return <see cref="Error"/> to the caller.</summary>
internal sealed class RollbackException(Inventory.Shared.Results.Error error) : Exception(error?.Message)
{
    public Inventory.Shared.Results.Error Error { get; } = error!;

    public RollbackException()
        : this(Inventory.Shared.Results.Error.Validation("Rolled back."))
    {
    }

    public RollbackException(string message)
        : this(Inventory.Shared.Results.Error.Validation(message))
    {
    }

    public RollbackException(string message, Exception innerException)
        : this(Inventory.Shared.Results.Error.Validation(message)) => _ = innerException;
}
