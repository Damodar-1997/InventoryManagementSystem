using Inventory.Shared.Results;

namespace Inventory.Application.Identity;

/// <summary>"Forgot password": <paramref name="Login"/> is the user name or e-mail typed on the sign-in screen.</summary>
public sealed record ForgotPasswordRequest(string Login);

/// <summary>The 6-digit code from the e-mail and the new password.</summary>
public sealed record ResetPasswordWithCodeRequest(string Login, string Code, string NewPassword);

/// <summary>
/// Self-service password reset. A 6-digit code is e-mailed from the business's own mailbox (the server's mailbox for
/// Super Admins). When it cannot be (no e-mail address, no mailbox), the people who may manage users are notified
/// so they can reset the password. The answer never says whether an account exists.
/// </summary>
public interface IPasswordRecoveryService
{
    /// <summary>Queues the request; the work happens in the background so the answer and its timing are the same for every login.</summary>
    Result Request(ForgotPasswordRequest request);

    /// <summary>Checks the code (5 tries, 15 minutes), sets the new password, unlocks the account and ends every session.</summary>
    Task<Result> ResetAsync(ResetPasswordWithCodeRequest request, CancellationToken cancellationToken);
}
