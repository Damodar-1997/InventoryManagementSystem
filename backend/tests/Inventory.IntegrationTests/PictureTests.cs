using System.Net;
using System.Net.Http.Json;
using System.Text;
using Inventory.IntegrationTests.Support;
using static Inventory.IntegrationTests.Support.Api;

namespace Inventory.IntegrationTests;

/// <summary>Business logos (Business Settings and the Super Admin) and users' profile pictures (User Management).</summary>
public class PictureTests(PostgresApi api)
{
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static MultipartFormDataContent Png() => CatalogTests.Upload(CatalogTests.Png, "logo.png", "image/png");

    [Fact]
    public async Task A_business_sets_its_logo_and_everyone_in_it_sees_it_but_no_other_business()
    {
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        (await owner.GetAsync(U("/api/v1/me/logo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        using (var form = Png())
        {
            var saved = await ReadAsync(await owner.PutAsync(U("/api/v1/settings/logo"), form, Ct));
            saved.GetProperty("pictureId").GetGuid().ShouldNotBe(Guid.Empty);
        }

        var context = await ReadAsync(await owner.GetAsync(U("/api/v1/me/context"), Ct));
        var logoId = context.GetProperty("tenant").GetProperty("logoId").GetGuid();
        (await ReadAsync(await owner.GetAsync(U("/api/v1/settings/business"), Ct))).GetProperty("logoId").GetGuid().ShouldBe(logoId);

        // A cashier of the business sees it too (sidebar), but cannot change it.
        var (_, cashierToken) = await CreateUserAsync(api, tenant, "BILLING_OPERATOR");
        using var cashier = api.ClientWith(cashierToken);
        var logo = await cashier.GetAsync(U("/api/v1/me/logo"), Ct);
        logo.StatusCode.ShouldBe(HttpStatusCode.OK);
        logo.Content.Headers.ContentType!.MediaType.ShouldBe("image/png");
        (await logo.Content.ReadAsByteArrayAsync(Ct)).ShouldBe(CatalogTests.Png);
        using (var form = Png())
        {
            (await cashier.PutAsync(U("/api/v1/settings/logo"), form, Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        }

        // Another business has no logo and cannot reach this one's.
        var other = await CreateTenantAsync(api);
        using var otherOwner = api.ClientWith(other.AdminToken);
        (await otherOwner.GetAsync(U("/api/v1/me/logo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        (await otherOwner.GetAsync(U($"/api/v1/platform/tenants/{tenant.Id}/logo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);

        // Only real pictures are accepted.
        using (var text = CatalogTests.Upload(Encoding.UTF8.GetBytes("not a picture at all"), "logo.png", "image/png"))
        {
            await owner.PutAsync(U("/api/v1/settings/logo"), text, Ct).ShouldFailAsync(HttpStatusCode.BadRequest, "invalid_file");
        }

        (await ReadAsync(await owner.DeleteAsync(U("/api/v1/settings/logo"), Ct))).GetProperty("pictureId").ValueKind.ShouldBe(System.Text.Json.JsonValueKind.Null);
        (await owner.GetAsync(U("/api/v1/me/logo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task The_super_admin_adds_a_logo_when_creating_a_business_and_can_replace_it()
    {
        using var platform = api.ClientWith(api.SuperAdminToken);
        var tenant = await CreateTenantAsync(api);
        using (var form = Png())
        {
            await ReadAsync(await platform.PutAsync(U($"/api/v1/platform/tenants/{tenant.Id}/logo"), form, Ct));
        }

        var detail = await ReadAsync(await platform.GetAsync(U($"/api/v1/platform/tenants/{tenant.Id}"), Ct));
        var first = detail.GetProperty("profile").GetProperty("logoId").GetGuid();
        (await platform.GetAsync(U($"/api/v1/platform/tenants/{tenant.Id}/logo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        using (var form = Png())
        {
            var replaced = await ReadAsync(await platform.PutAsync(U($"/api/v1/platform/tenants/{tenant.Id}/logo"), form, Ct));
            replaced.GetProperty("pictureId").GetGuid().ShouldNotBe(first);
        }

        // The business's own users see the Super Admin's logo.
        using var owner = api.ClientWith(tenant.AdminToken);
        (await owner.GetAsync(U("/api/v1/me/logo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await platform.GetAsync(U($"/api/v1/platform/tenants/{Guid.NewGuid()}/logo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task An_admin_sets_a_users_profile_picture_which_the_user_sees_as_their_own()
    {
        var tenant = await CreateTenantAsync(api);
        using var owner = api.ClientWith(tenant.AdminToken);
        var (userId, userToken) = await CreateUserAsync(api, tenant, "BILLING_OPERATOR");

        using (var form = Png())
        {
            await ReadAsync(await owner.PutAsync(U($"/api/v1/users/{userId}/photo"), form, Ct));
        }

        var detail = await ReadAsync(await owner.GetAsync(U($"/api/v1/users/{userId}"), Ct));
        var photoId = detail.GetProperty("photoId").GetGuid();
        var list = await ReadAsync(await owner.GetAsync(U("/api/v1/users?pageSize=100"), Ct));
        list.GetProperty("items").EnumerateArray().Single(u => u.GetProperty("id").GetGuid() == userId).GetProperty("photoId").GetGuid().ShouldBe(photoId);
        (await owner.GetAsync(U($"/api/v1/users/{userId}/photo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);

        using var user = api.ClientWith(userToken);
        (await ReadAsync(await user.GetAsync(U("/api/v1/me/context"), Ct))).GetProperty("user").GetProperty("photoId").GetGuid().ShouldBe(photoId);
        (await user.GetAsync(U("/api/v1/me/photo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        using (var form = Png())
        {
            (await user.PutAsync(U($"/api/v1/users/{userId}/photo"), form, Ct)).StatusCode.ShouldBe(HttpStatusCode.Forbidden);
        }

        // Another business cannot see or change it.
        var other = await CreateTenantAsync(api);
        using var otherOwner = api.ClientWith(other.AdminToken);
        (await otherOwner.GetAsync(U($"/api/v1/users/{userId}/photo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
        using (var form = Png())
        {
            await otherOwner.PutAsync(U($"/api/v1/users/{userId}/photo"), form, Ct).ShouldFailAsync(HttpStatusCode.NotFound, "not_found");
        }

        await ReadAsync(await owner.DeleteAsync(U($"/api/v1/users/{userId}/photo"), Ct));
        (await user.GetAsync(U("/api/v1/me/photo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Any_user_changes_their_own_profile_picture_on_my_account_and_only_their_own()
    {
        var tenant = await CreateTenantAsync(api);
        var (userId, userToken) = await CreateUserAsync(api, tenant, "BILLING_OPERATOR");
        using var user = api.ClientWith(userToken);

        using (var form = Png())
        {
            var saved = await ReadAsync(await user.PutAsync(U("/api/v1/me/photo"), form, Ct));
            (await ReadAsync(await user.GetAsync(U("/api/v1/me/context"), Ct))).GetProperty("user").GetProperty("photoId").GetGuid()
                .ShouldBe(saved.GetProperty("pictureId").GetGuid());
        }

        // It is their picture: the owner sees it on the user, and the owner's own picture is untouched.
        using var owner = api.ClientWith(tenant.AdminToken);
        (await owner.GetAsync(U($"/api/v1/users/{userId}/photo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.OK);
        (await owner.GetAsync(U("/api/v1/me/photo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);

        await ReadAsync(await user.DeleteAsync(U("/api/v1/me/photo"), Ct));
        (await user.GetAsync(U("/api/v1/me/photo"), Ct)).StatusCode.ShouldBe(HttpStatusCode.NotFound);
    }
}
