namespace Inventory.Shared.Results;

/// <summary>
/// Collects per-field validation messages (field name in camelCase, as the client sends it). Turned into one
/// <c>validation_failed</c> error whose <c>fields</c> extension maps each field to its message, so forms can show
/// the message next to the input.
/// </summary>
public sealed class FieldErrors
{
    private readonly Dictionary<string, string> _errors = new(StringComparer.Ordinal);

    public bool IsEmpty => _errors.Count == 0;

    public IReadOnlyDictionary<string, string> All => _errors;

    /// <summary>Records <paramref name="message"/> for <paramref name="field"/>; the first message per field wins.</summary>
    public FieldErrors Add(string field, string message)
    {
        _errors.TryAdd(field, message);
        return this;
    }

    /// <summary>Adds <paramref name="message"/> when <paramref name="failed"/> is true.</summary>
    public FieldErrors AddIf(bool failed, string field, string message) => failed ? Add(field, message) : this;

    public Error ToError()
    {
        var message = _errors.Count == 1 ? _errors.Values.First() : "Some fields need attention.";
        return Error.Validation(message, new Dictionary<string, object?> { ["fields"] = new Dictionary<string, string>(_errors, StringComparer.Ordinal) });
    }

    /// <summary>A single-field validation error.</summary>
    public static Error For(string field, string message) => new FieldErrors().Add(field, message).ToError();
}
