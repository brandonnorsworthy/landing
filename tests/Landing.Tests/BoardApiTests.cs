using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using Landing.Api.Domain;
using Landing.Api.Endpoints;
using Npgsql;

namespace Landing.Tests;

public sealed class BoardApiTests(DatabaseFixture db) : IClassFixture<DatabaseFixture>, IAsyncLifetime
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter(JsonNamingPolicy.CamelCase) },
    };

    private LandingFactory _factory = null!;
    private HttpClient _http = null!;

    public Task InitializeAsync()
    {
        _factory = new LandingFactory(db);
        _http = _factory.CreateClient();
        return Task.CompletedTask;
    }

    public async Task DisposeAsync()
    {
        _http.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<BoardDto> BoardAsync() => (await _http.GetFromJsonAsync<BoardDto>("/api/board", Json))!;

    private async Task<int> CreateAsync(string name, string url, int? groupId = null, string? newGroup = null, bool favorite = false)
    {
        var res = await _http.PostAsJsonAsync("/api/bookmarks",
            new BookmarkInput(name, url, groupId, newGroup, IconKind.Initials, "teal", favorite, false, false), Json);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
    }

    /// <summary>The status checker writes to bookmarks all the time; a move that meets such a write must still be saved.</summary>
    [Fact]
    public async Task Move_is_saved_when_a_status_check_writes_the_same_bookmark()
    {
        var id = await CreateAsync("busy", "http://192.168.5.100:7001", newGroup: "busy from");
        var other = await CreateAsync("other", "http://192.168.5.100:7002", newGroup: "busy to");
        var target = Assert.Single((await BoardAsync()).Groups, g => g.Bookmarks.Any(b => b.Id == other)).Id;

        await using var checker = new NpgsqlConnection(db.ConnectionString);
        await checker.OpenAsync();
        await using var tx = await checker.BeginTransactionAsync();
        await using (var write = new NpgsqlCommand($"UPDATE bookmarks SET response_ms = 5 WHERE id = {id}", checker, tx))
        {
            Assert.Equal(1, await write.ExecuteNonQueryAsync());
        }

        var move = _http.PostAsJsonAsync($"/api/bookmarks/{id}/move", new MoveInput(target, 0), Json);
        await WaitForBlockedQueryAsync();
        await tx.CommitAsync();

        Assert.Equal(HttpStatusCode.NoContent, (await move).StatusCode);
        var moved = Assert.Single((await BoardAsync()).Groups, g => g.Id == target);
        Assert.Equal([id, other], moved.Bookmarks.Select(b => b.Id));
    }

    private async Task WaitForBlockedQueryAsync()
    {
        await using var conn = new NpgsqlConnection(db.ConnectionString);
        await conn.OpenAsync();
        for (var i = 0; i < 200; i++)
        {
            await using var cmd = new NpgsqlCommand(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'", conn);
            if ((long)(await cmd.ExecuteScalarAsync())! > 0)
            {
                return;
            }

            await Task.Delay(50);
        }

        Assert.Fail("The move never met the other write.");
    }

    [Fact]
    public async Task Bookmark_lifecycle_create_edit_move_reorder_delete_restore()
    {
        var arcane = await CreateAsync("Arcane", "http://192.168.5.100:10000", newGroup: "infrastructure", favorite: true);
        var board = await BoardAsync();
        var infra = Assert.Single(board.Groups, g => g.Name == "infrastructure");
        var spokes = await CreateAsync("Spokes", "http://192.168.5.100:10050", groupId: infra.Id);
        var home = await CreateAsync("Digital Hearth", "http://192.168.5.100:3021", newGroup: "home projects");

        // Edit: rename, flag private + temporary.
        var put = await _http.PutAsJsonAsync($"/api/bookmarks/{spokes}",
            new BookmarkInput("Spokes MCP", "http://192.168.5.100:10050/", infra.Id, null, IconKind.Initials, "moss", false, true, true), Json);
        Assert.Equal(HttpStatusCode.NoContent, put.StatusCode);

        // Reorder within the group: Spokes to the front.
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PostAsJsonAsync($"/api/bookmarks/{spokes}/move", new MoveInput(infra.Id, 0), Json)).StatusCode);
        board = await BoardAsync();
        infra = board.Groups.Single(g => g.Name == "infrastructure");
        Assert.Equal([spokes, arcane], infra.Bookmarks.Select(b => b.Id));
        var edited = infra.Bookmarks[0];
        Assert.Equal("Spokes MCP", edited.Name);
        Assert.True(edited.IsPrivate);
        Assert.True(edited.IsTemporary);
        Assert.Equal("moss", edited.IconColor);
        Assert.Equal(LinkStatus.Unknown, edited.Status);

        // Move across groups to index 1.
        var homeGroup = board.Groups.Single(g => g.Name == "home projects");
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PostAsJsonAsync($"/api/bookmarks/{arcane}/move", new MoveInput(homeGroup.Id, 5), Json)).StatusCode);
        board = await BoardAsync();
        Assert.Equal([spokes], board.Groups.Single(g => g.Name == "infrastructure").Bookmarks.Select(b => b.Id));
        Assert.Equal([home, arcane], board.Groups.Single(g => g.Name == "home projects").Bookmarks.Select(b => b.Id));

        // Delete hides it; the group can't be deleted while it has bookmarks; restore brings it back.
        Assert.Equal(HttpStatusCode.NoContent, (await _http.DeleteAsync($"/api/bookmarks/{home}")).StatusCode);
        Assert.DoesNotContain((await BoardAsync()).Groups.SelectMany(g => g.Bookmarks), b => b.Id == home);
        Assert.Equal(HttpStatusCode.Conflict, (await _http.DeleteAsync($"/api/groups/{homeGroup.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PostAsync($"/api/bookmarks/{home}/restore", null)).StatusCode);
        Assert.Contains((await BoardAsync()).Groups.SelectMany(g => g.Bookmarks), b => b.Id == home);
    }

    [Fact]
    public async Task Move_sets_clears_or_keeps_temporary_together_with_the_place()
    {
        var a = await CreateAsync("a", "http://192.168.5.100:1", newGroup: "temp-home");
        var home = (await BoardAsync()).Groups.Single(g => g.Name == "temp-home").Id;
        var b = await CreateAsync("b", "http://192.168.5.100:2", groupId: home);
        var c = await CreateAsync("c", "http://192.168.5.100:3", newGroup: "temp-other");
        var other = (await BoardAsync()).Groups.Single(g => g.Name == "temp-other").Id;

        async Task<HttpStatusCode> Move(int id, object body) =>
            (await _http.PostAsJsonAsync($"/api/bookmarks/{id}/move", body, Json)).StatusCode;
        async Task Expect(int group, params (int, bool)[] expected) =>
            Assert.Equal(expected, (await BoardAsync()).Groups.Single(g => g.Id == group).Bookmarks.Select(x => (x.Id, x.IsTemporary)));

        // Set, staying where it is.
        Assert.Equal(HttpStatusCode.NoContent, await Move(a, new { groupId = home, index = 0, isTemporary = true }));
        await Expect(home, (a, true), (b, false));

        // Left out or null: kept. The index counts the temporary one too.
        Assert.Equal(HttpStatusCode.NoContent, await Move(c, new { groupId = home, index = 1 }));
        await Expect(home, (a, true), (c, false), (b, false));
        Assert.Equal(HttpStatusCode.NoContent, await Move(a, new { groupId = home, index = 1, isTemporary = (bool?)null }));
        await Expect(home, (c, false), (a, true), (b, false));

        // A group that isn't there changes nothing.
        Assert.Equal(HttpStatusCode.BadRequest, await Move(a, new { groupId = int.MaxValue, index = 0, isTemporary = false }));
        await Expect(home, (c, false), (a, true), (b, false));

        // Cleared while moving to another group.
        Assert.Equal(HttpStatusCode.NoContent, await Move(a, new { groupId = other, index = 0, isTemporary = false }));
        await Expect(home, (c, false), (b, false));
        await Expect(other, (a, false));
    }

    [Fact]
    public async Task Survives_a_restart()
    {
        var id = await CreateAsync("Plex", "http://192.168.5.100:32400/web", newGroup: "media");
        await using var second = new LandingFactory(db);
        using var http = second.CreateClient();
        var board = (await http.GetFromJsonAsync<BoardDto>("/api/board", Json))!;
        Assert.Contains(board.Groups.SelectMany(g => g.Bookmarks), b => b.Id == id && b.Name == "Plex");
    }

    [Theory]
    [InlineData("192.168.5.100 3080", "url")]
    [InlineData("javascript:alert(1)", "url")]
    [InlineData("ftp://files.local/", "url")]
    [InlineData("http://user:pass@192.168.5.1/", "url")]
    [InlineData("", "url")]
    [InlineData("file://fileserver/share/page.html", "url")]
    [InlineData("/home/me/page.html", "url")]
    [InlineData("file:///", "url")]
    [InlineData("file:page.html", "url")]
    public async Task Rejects_bad_urls(string url, string field)
    {
        var res = await _http.PostAsJsonAsync("/api/bookmarks",
            new BookmarkInput("x", url, null, "g", IconKind.Initials, "teal", false, false, false), Json);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        var body = await res.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(body.GetProperty("errors").TryGetProperty(field, out _));
    }

    [Fact]
    public async Task Saves_a_local_file_url_without_fetching_it()
    {
        const string url = "file:///run/user/1000/doc/2Q3QgPNGkE68zMizEZbPPA/index.html";
        var res = await _http.PostAsJsonAsync("/api/bookmarks",
            new BookmarkInput("Artifact", url, null, "local files", IconKind.Favicon, "plum", false, true, false), Json);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var id = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();

        var saved = (await BoardAsync()).Groups.Single(g => g.Name == "local files").Bookmarks.Single();
        Assert.Equal(id, saved.Id);
        Assert.Equal(url, saved.Url);
        Assert.Equal(IconKind.Initials, saved.IconKind);
        Assert.Equal(LinkStatus.Unknown, saved.Status);

        var preview = await _http.PostAsJsonAsync("/api/preview", new PreviewInput(url), Json);
        Assert.Equal(HttpStatusCode.OK, preview.StatusCode);
        var p = (await preview.Content.ReadFromJsonAsync<PreviewDto>(Json))!;
        Assert.Null(p.Title);
        Assert.Null(p.FaviconDataUrl);
        Assert.Contains(p.Duplicates, d => d.Id == id);
    }

    [Fact]
    public async Task Rejects_missing_name_unknown_color_and_missing_group()
    {
        var res = await _http.PostAsJsonAsync("/api/bookmarks",
            new BookmarkInput("  ", "http://192.168.5.100", null, null, IconKind.Initials, "neon", false, false, false), Json);
        Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
        var errors = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errors");
        Assert.True(errors.TryGetProperty("name", out _));
        Assert.True(errors.TryGetProperty("iconColor", out _));
        Assert.True(errors.TryGetProperty("groupId", out _));
    }

    [Fact]
    public async Task Long_url_suggestion_for_space_typo()
    {
        var res = await _http.PostAsJsonAsync("/api/bookmarks",
            new BookmarkInput("x", "192.168.5.100 3080", null, "g", IconKind.Initials, "teal", false, false, false), Json);
        var msg = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errors").GetProperty("url")[0].GetString();
        Assert.Contains("http://192.168.5.100:3080", msg, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Preview_reads_title_favicon_and_flags_duplicates()
    {
        await using var site = await FakeSite.StartAsync();
        await CreateAsync("Existing", site.BaseUrl + "/page", newGroup: "dupes");
        var res = await _http.PostAsJsonAsync("/api/preview", new PreviewInput(site.BaseUrl + "/page/"), Json);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var preview = (await res.Content.ReadFromJsonAsync<PreviewDto>(Json))!;
        Assert.Equal("Test & Site", preview.Title);
        Assert.StartsWith("data:image/png;base64,", preview.FaviconDataUrl, StringComparison.Ordinal);
        Assert.Contains(preview.Duplicates, d => d.Name == "Existing" && d.GroupName == "dupes");
    }

    [Fact]
    public async Task Preview_of_loopback_reads_nothing_unless_the_test_switch_allows_it()
    {
        await using var site = await FakeSite.StartAsync();
        var input = new PreviewInput(site.BaseUrl + "/page");
        var allowed = (await (await _http.PostAsJsonAsync("/api/preview", input, Json)).Content.ReadFromJsonAsync<PreviewDto>(Json))!;
        Assert.Equal("Test & Site", allowed.Title);

        await using var guarded = new LandingFactory(db, allowLoopback: false);
        using var http = guarded.CreateClient();
        var res = await http.PostAsJsonAsync("/api/preview", input, Json);
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        var refused = (await res.Content.ReadFromJsonAsync<PreviewDto>(Json))!;
        Assert.Null(refused.Title);
        Assert.Null(refused.FaviconDataUrl);

        var saved = await http.PostAsJsonAsync("/api/bookmarks",
            new BookmarkInput("Self", site.BaseUrl + "/page", null, "guarded", IconKind.Favicon, "teal", false, false, false), Json);
        Assert.Equal(HttpStatusCode.Created, saved.StatusCode);
        Assert.False((await saved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("faviconFound").GetBoolean());
    }

    [Fact]
    public async Task Svg_favicons_are_refused_and_saved_favicons_are_served_sandboxed()
    {
        await using var site = await FakeSite.StartAsync();
        var svg = (await (await _http.PostAsJsonAsync("/api/preview", new PreviewInput(site.BaseUrl + "/svgpage"), Json))
            .Content.ReadFromJsonAsync<PreviewDto>(Json))!;
        Assert.Null(svg.FaviconDataUrl);

        var res = await _http.PostAsJsonAsync("/api/bookmarks",
            new BookmarkInput("Icon", site.BaseUrl + "/page", null, "icons", IconKind.Favicon, "teal", false, false, false), Json);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var bm = (await BoardAsync()).Groups.Single(g => g.Name == "icons").Bookmarks.Single();
        Assert.Equal(IconKind.Favicon, bm.IconKind);
        var icon = await _http.GetAsync(bm.IconUrl);
        Assert.Equal("image/png", icon.Content.Headers.ContentType?.MediaType);
        Assert.Contains("sandbox", icon.Headers.GetValues("Content-Security-Policy").Single(), StringComparison.Ordinal);
        Assert.Equal(FakeSite.PngBytes, await icon.Content.ReadAsByteArrayAsync());
    }

    [Fact]
    public async Task Pages_carry_security_headers_and_health_reports_ok()
    {
        var res = await _http.GetAsync("/health");
        Assert.Equal(HttpStatusCode.OK, res.StatusCode);
        Assert.Contains("default-src 'self'", res.Headers.GetValues("Content-Security-Policy").Single(), StringComparison.Ordinal);
        Assert.Equal("nosniff", res.Headers.GetValues("X-Content-Type-Options").Single());
    }

    [Fact]
    public async Task Groups_create_rename_reorder_delete()
    {
        var a = (await (await _http.PostAsJsonAsync("/api/groups", new GroupInput("alpha", GroupKind.Normal, "amber"), Json)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        var b = (await (await _http.PostAsJsonAsync("/api/groups", new GroupInput("external links", GroupKind.External, "plum"), Json)).Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
        Assert.Equal(HttpStatusCode.BadRequest, (await _http.PostAsJsonAsync("/api/groups", new GroupInput("alpha", null, "amber"), Json)).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PutAsJsonAsync($"/api/groups/{a}", new GroupInput("alpha two", null, "moss"), Json)).StatusCode);

        var ids = (await BoardAsync()).Groups.Select(g => g.Id).ToList();
        ids.Remove(b);
        ids.Insert(0, b);
        Assert.Equal(HttpStatusCode.NoContent, (await _http.PostAsJsonAsync("/api/groups/reorder", new ReorderInput(ids), Json)).StatusCode);
        var board = await BoardAsync();
        Assert.Equal(b, board.Groups[0].Id);
        Assert.Equal(GroupKind.External, board.Groups[0].Kind);
        Assert.Contains(board.Groups, g => g.Name == "alpha two" && g.Color == "moss");
        Assert.Equal(HttpStatusCode.NoContent, (await _http.DeleteAsync($"/api/groups/{a}")).StatusCode);
    }

    private async Task<int> CreateGroupAsync(GroupInput input)
    {
        var res = await _http.PostAsJsonAsync("/api/groups", input, Json);
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        return (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetInt32();
    }

    private async Task<GroupDto> GroupAsync(int id) => (await BoardAsync()).Groups.Single(g => g.Id == id);

    [Fact]
    public async Task Group_border_defaults_to_none_and_can_be_set_kept_and_cleared()
    {
        var id = await CreateGroupAsync(new GroupInput("border", null, "teal"));
        Assert.Equal("none", (await GroupAsync(id)).BorderStyle);

        foreach (var style in new[] { "solid", "dashed", "dotted" })
        {
            var set = await _http.PutAsJsonAsync($"/api/groups/{id}", new GroupInput("border", null, null, style), Json);
            Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
            Assert.Equal(style, (await GroupAsync(id)).BorderStyle);
        }

        // Left out entirely, as an older caller would: the stored style stays.
        var keep = await _http.PutAsJsonAsync($"/api/groups/{id}", new { name = "border renamed", color = "moss" });
        Assert.Equal(HttpStatusCode.NoContent, keep.StatusCode);
        Assert.Equal("dotted", (await GroupAsync(id)).BorderStyle);

        var clear = await _http.PutAsJsonAsync($"/api/groups/{id}", new GroupInput("border", null, null, "none"), Json);
        Assert.Equal(HttpStatusCode.NoContent, clear.StatusCode);
        Assert.Equal("none", (await GroupAsync(id)).BorderStyle);

        var created = await CreateGroupAsync(new GroupInput("born dashed", null, "teal", "dashed"));
        Assert.Equal("dashed", (await GroupAsync(created)).BorderStyle);
    }

    [Theory]
    [InlineData("double")]
    [InlineData("Solid")]
    [InlineData("")]
    public async Task Rejects_unknown_group_border(string style)
    {
        var id = await CreateGroupAsync(new GroupInput("bad border " + style, null, "teal"));
        foreach (var res in new[]
        {
            await _http.PostAsJsonAsync("/api/groups", new GroupInput("other " + style, null, "teal", style), Json),
            await _http.PutAsJsonAsync($"/api/groups/{id}", new GroupInput("bad border " + style, null, null, style), Json),
        })
        {
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            var errors = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errors");
            Assert.True(errors.TryGetProperty("borderStyle", out _));
        }

        Assert.Equal("none", (await GroupAsync(id)).BorderStyle);
    }

    [Fact]
    public async Task Group_background_defaults_to_none_and_can_be_set_kept_and_cleared()
    {
        var id = await CreateGroupAsync(new GroupInput("tint", null, "teal"));
        Assert.Equal("none", (await GroupAsync(id)).Background);

        foreach (var key in Palette.Keys)
        {
            var set = await _http.PutAsJsonAsync($"/api/groups/{id}", new GroupInput("tint", null, null, null, key), Json);
            Assert.Equal(HttpStatusCode.NoContent, set.StatusCode);
            Assert.Equal(key, (await GroupAsync(id)).Background);
        }

        // Left out entirely, as an older caller would: the stored tint stays.
        var keep = await _http.PutAsJsonAsync($"/api/groups/{id}", new { name = "tint renamed", color = "moss" });
        Assert.Equal(HttpStatusCode.NoContent, keep.StatusCode);
        Assert.Equal(Palette.Keys[^1], (await GroupAsync(id)).Background);

        var clear = await _http.PutAsJsonAsync($"/api/groups/{id}", new GroupInput("tint", null, null, null, "none"), Json);
        Assert.Equal(HttpStatusCode.NoContent, clear.StatusCode);
        Assert.Equal("none", (await GroupAsync(id)).Background);

        var created = await CreateGroupAsync(new GroupInput("born plum", null, "teal", null, "plum"));
        Assert.Equal("plum", (await GroupAsync(created)).Background);
    }

    [Theory]
    [InlineData("neon")]
    [InlineData("Teal")]
    [InlineData("")]
    public async Task Rejects_unknown_group_background(string key)
    {
        var id = await CreateGroupAsync(new GroupInput("bad tint " + key, null, "teal"));
        foreach (var res in new[]
        {
            await _http.PostAsJsonAsync("/api/groups", new GroupInput("another " + key, null, "teal", null, key), Json),
            await _http.PutAsJsonAsync($"/api/groups/{id}", new GroupInput("bad tint " + key, null, null, null, key), Json),
        })
        {
            Assert.Equal(HttpStatusCode.BadRequest, res.StatusCode);
            var errors = (await res.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("errors");
            Assert.True(errors.TryGetProperty("background", out _));
        }

        Assert.Equal("none", (await GroupAsync(id)).Background);
    }

    /// <summary>After a rollback the previous release inserts groups without the newer columns.</summary>
    [Fact]
    public async Task A_group_inserted_without_the_look_columns_gets_none()
    {
        await using (var conn = new NpgsqlConnection(db.ConnectionString))
        {
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "INSERT INTO groups (name, kind, color, sort_order, created_at) VALUES ('old release', 'Normal', 'terra', 99, now())",
                conn);
            await cmd.ExecuteNonQueryAsync();
        }

        var group = (await BoardAsync()).Groups.Single(g => g.Name == "old release");
        Assert.Equal("none", group.BorderStyle);
        Assert.Equal("none", group.Background);
    }

    [Fact]
    public async Task A_group_named_by_a_new_bookmark_has_no_look()
    {
        var res = await _http.PostAsJsonAsync("/api/bookmarks",
            new { name = "x", url = "http://192.168.5.100", newGroupName = "made by a bookmark" });
        Assert.Equal(HttpStatusCode.Created, res.StatusCode);
        var group = (await BoardAsync()).Groups.Single(g => g.Name == "made by a bookmark");
        Assert.Equal("none", group.BorderStyle);
        Assert.Equal("none", group.Background);
    }
}
