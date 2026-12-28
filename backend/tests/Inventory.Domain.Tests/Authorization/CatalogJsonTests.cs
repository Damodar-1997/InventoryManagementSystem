using System.Text.Json;
using System.Text.Json.Nodes;
using Inventory.Domain.Authorization;
using Inventory.Domain.Features;

namespace Inventory.Domain.Tests.Authorization;

/// <summary>
/// The phone-only app (ADR 0020) decides features and permissions on the phone, from
/// <c>packages/shared/src/catalog.json</c>. This test fails when that file and the server's catalogues differ.
/// To write the file again after changing a catalogue, run the tests with the environment variable
/// <c>IMS_WRITE_CATALOG=1</c>.
/// </summary>
public class CatalogJsonTests
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { WriteIndented = true };

    [Fact]
    public void The_shared_catalog_file_matches_the_server()
    {
        var expected = Build();
        var path = SharedCatalogPath();

        if (Environment.GetEnvironmentVariable("IMS_WRITE_CATALOG") == "1")
        {
            File.WriteAllText(path, expected.ToJsonString(Json).ReplaceLineEndings("\n") + "\n");
        }

        File.Exists(path).ShouldBeTrue($"{path} is missing. Run the tests with IMS_WRITE_CATALOG=1.");
        var actual = JsonNode.Parse(File.ReadAllText(path));
        JsonNode.DeepEquals(actual, expected).ShouldBeTrue(
            "packages/shared/src/catalog.json differs from the server's catalogues. Run the tests with IMS_WRITE_CATALOG=1.");
    }

    private static JsonObject Build()
    {
        var featureOrder = FeatureCatalog.All.Select(f => f.Code).ToList();

        var features = new JsonArray(FeatureCatalog.All.Select(f => (JsonNode)new JsonObject
        {
            ["code"] = f.Code,
            ["name"] = f.Name,
            ["module"] = f.Module,
            ["description"] = f.Description,
            ["isCore"] = f.IsCore,
            ["sortOrder"] = f.SortOrder,
            ["requiresAll"] = new JsonArray(f.RequiresAll.Select(g => (JsonNode)new JsonArray(g.Select(c => (JsonNode)JsonValue.Create(c)!).ToArray())).ToArray()),
        }).ToArray());

        var permissions = new JsonArray(PermissionCatalog.All.Where(p => !p.IsPlatform).Select(p => (JsonNode)new JsonObject
        {
            ["code"] = p.Code,
            ["feature"] = p.FeatureCode,
            ["description"] = p.Description,
        }).ToArray());

        var roles = new JsonArray(SystemRoles.TenantRoles.Select(r => (JsonNode)new JsonObject
        {
            ["code"] = r.Code,
            ["name"] = r.Name,
            ["description"] = r.Description,
            ["permissions"] = Codes(PermissionCatalog.TenantCodes.Where(r.Permissions.Contains)),
        }).ToArray());

        var plans = new JsonArray(FeaturePlanCatalog.All.Select(p => (JsonNode)new JsonObject
        {
            ["code"] = p.Code,
            ["name"] = p.Name,
            ["description"] = p.Description,
            ["isDefault"] = p.IsDefault,
            ["features"] = Codes(featureOrder.Where(p.Features.Contains)),
        }).ToArray());

        return new JsonObject
        {
            ["features"] = features,
            ["permissions"] = permissions,
            ["roles"] = roles,
            ["plans"] = plans,
        };
    }

    private static JsonArray Codes(IEnumerable<string> codes) => new(codes.Select(c => (JsonNode)JsonValue.Create(c)!).ToArray());

    /// <summary>packages/shared/src/catalog.json, found by walking up from the test's output folder.</summary>
    private static string SharedCatalogPath()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            var candidate = Path.Combine(dir.FullName, "packages", "shared", "src");
            if (Directory.Exists(candidate))
            {
                return Path.Combine(candidate, "catalog.json");
            }
        }

        throw new DirectoryNotFoundException("packages/shared/src was not found above " + AppContext.BaseDirectory);
    }
}
