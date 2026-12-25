using System.Reflection;
using NetArchTest.Rules;

namespace Inventory.ArchitectureTests;

/// <summary>
/// Clean Architecture dependency rules (docs/design/01-architecture.md §3).
/// These fail the build if a layer reaches "outward".
/// </summary>
public class LayerDependencyTests
{
    private static readonly Assembly Shared = typeof(Shared.AssemblyReference).Assembly;
    private static readonly Assembly Domain = typeof(Domain.AssemblyReference).Assembly;
    private static readonly Assembly Application = typeof(Application.AssemblyReference).Assembly;
    private static readonly Assembly Infrastructure = typeof(Infrastructure.AssemblyReference).Assembly;
    private static readonly Assembly Api = typeof(Program).Assembly;

    private const string DomainNs = "Inventory.Domain";
    private const string ApplicationNs = "Inventory.Application";
    private const string InfrastructureNs = "Inventory.Infrastructure";
    private const string ApiNs = "Inventory.API";

    [Fact]
    public void Shared_depends_on_no_other_layer()
    {
        AssertNoDependency(Shared, DomainNs, ApplicationNs, InfrastructureNs, ApiNs);
    }

    [Fact]
    public void Domain_depends_only_on_Shared()
    {
        AssertNoDependency(Domain, ApplicationNs, InfrastructureNs, ApiNs,
            "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore", "Npgsql");
    }

    [Fact]
    public void Application_does_not_depend_on_Infrastructure_Api_or_frameworks()
    {
        AssertNoDependency(Application, InfrastructureNs, ApiNs,
            "Microsoft.EntityFrameworkCore", "Microsoft.AspNetCore", "Npgsql");
    }

    [Fact]
    public void Infrastructure_does_not_depend_on_Api()
    {
        AssertNoDependency(Infrastructure, ApiNs);
    }

    [Fact]
    public void Layers_do_not_reference_banned_commercial_libraries()
    {
        // docs/design/08-dependencies-licenses.md §5
        string[] banned = ["MediatR", "AutoMapper", "FluentAssertions", "QuestPDF", "SixLabors.ImageSharp", "OfficeOpenXml"];
        foreach (var assembly in new[] { Shared, Domain, Application, Infrastructure, Api })
        {
            AssertNoDependency(assembly, banned);
        }
    }

    private static void AssertNoDependency(Assembly assembly, params string[] forbidden)
    {
        var result = Types.InAssembly(assembly).ShouldNot().HaveDependencyOnAny(forbidden).GetResult();

        result.IsSuccessful.ShouldBeTrue(
            $"{assembly.GetName().Name} must not depend on [{string.Join(", ", forbidden)}]. " +
            $"Offending types: {string.Join(", ", result.FailingTypeNames ?? [])}");
    }
}
