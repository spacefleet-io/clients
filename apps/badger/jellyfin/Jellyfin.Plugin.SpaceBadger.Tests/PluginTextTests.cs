using System.Runtime.CompilerServices;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.SpaceBadger.Localization;
using Xunit;
using Xunit.Abstractions;

namespace Jellyfin.Plugin.SpaceBadger.Tests;

/// <summary>
/// @regression-proof Chris 2026-12-12: "make sure all text in all apps is translated". Everything the plugin shows
/// outside its settings page (plugin list, dashboard task, activity log, on-screen messages, NFO tagline, service
/// status) exists in en, fr, nl, de and es and follows the server's display language.
/// </summary>
public sealed partial class PluginTextTests
{
    private const string Id = "[jellyfin-plugintext]";
    private readonly ITestOutputHelper _output;

    public PluginTextTests(ITestOutputHelper output)
    {
        _output = output;
    }

    [GeneratedRegex(@"\{\d+\}")]
    private static partial Regex Placeholder();

    // A string literal holding at least two words: an English sentence or title, not an id.
    [GeneratedRegex(@"\$?""(?<text>[A-Za-z][^""]*\s[^""]*)""")]
    private static partial Regex SentenceLiteral();

    // Places whose text a Jellyfin user reads.
    [GeneratedRegex(@"\b(Header|Text|ShortOverview|Overview|Status|LastStartError)\s*=[^=>]|new ActivityLog\(|LogActivityAsync\(|\b(Name|Description)\s*=>|new XElement\(""tagline""")]
    private static partial Regex UserFacingSite();

    private static string PluginSource([CallerFilePath] string here = "") =>
        Path.GetFullPath(Path.Combine(Path.GetDirectoryName(here)!, "..", "Jellyfin.Plugin.SpaceBadger"));

    private static IEnumerable<(string Key, string Language, string Value)> AllValues() =>
        PluginText.Texts.SelectMany(entry => PluginText.Languages.Select(language => (entry.Key, language, entry.Value.In(language))));

    private static string[] Placeholders(string value) =>
        Placeholder().Matches(value).Select(m => m.Value).OrderBy(v => v, StringComparer.Ordinal).ToArray();

    /** @req UX-I18N-02[badger-jellyfin] */
    [Fact]
    public void EveryTextExistsInAllFiveLanguagesWithTheSamePlaceholders()
    {
        var problems = new List<string>();
        foreach (var (key, entry) in PluginText.Texts)
        {
            var english = Placeholders(entry.En);
            foreach (var language in PluginText.Languages)
            {
                var value = entry.In(language);
                if (string.IsNullOrWhiteSpace(value))
                {
                    problems.Add($"{key}.{language} is empty");
                }
                else if (!english.SequenceEqual(Placeholders(value)))
                {
                    problems.Add($"{key}.{language} placeholders {string.Join(",", Placeholders(value))} differ from en {string.Join(",", english)}");
                }

                if (language != "en" && value == entry.En && value.Contains(' ', StringComparison.Ordinal))
                {
                    problems.Add($"{key}.{language} is still English: {value}");
                }
            }
        }

        _output.WriteLine($"{Id} {PluginText.Texts.Count} texts x {PluginText.Languages.Length} languages, {problems.Count} problems");
        problems.ForEach(p => _output.WriteLine($"{Id} {p}"));
        Assert.Empty(problems);
    }

    /** @req UX-I18N-02[badger-jellyfin] @req UX-I18N-05[badger-jellyfin] */
    [Theory]
    [InlineData("fr-FR", "fr")]
    [InlineData("fr", "fr")]
    [InlineData("de-DE", "de")]
    [InlineData("nl", "nl")]
    [InlineData("es-MX", "es")]
    [InlineData("en-US", "en")]
    [InlineData("ja", "en")]
    [InlineData("", "en")]
    [InlineData(null, "en")]
    public void TheServerLanguagePicksTheTextsAndUnknownLanguagesFallBackToEnglish(string? culture, string language)
    {
        Assert.Equal(language, PluginText.Language(culture));
        Assert.Equal(PluginText.Texts["taskName"].In(language), PluginText.Get("taskName", culture));
    }

    /** @req UX-I18N-02[badger-jellyfin] */
    [Fact]
    public void ArgumentsAreFilledIn()
    {
        var text = PluginText.Get("deletedOverview", "fr-FR", "Alien");
        _output.WriteLine($"{Id} {text}");
        Assert.Equal("«\u202fAlien\u202f» a été supprimé dans Jellyfin et retiré définitivement de Badger.", text);
        Assert.Equal(
            "Der Badger-Dienst ist nicht verfügbar: timeout",
            PluginText.Get("serviceUnavailable", "de", "timeout"));
    }

    /** @req UX-I18N-02[badger-jellyfin] */
    [Theory]
    [InlineData("en", "15 January 2027")]
    [InlineData("fr-FR", "15 janvier 2027")]
    [InlineData("nl", "15 januari 2027")]
    [InlineData("de", "15. Januar 2027")]
    [InlineData("es", "15 de enero de 2027")]
    public void TheWipeDateIsWrittenInTheServerLanguage(string culture, string expected)
    {
        Assert.Equal(expected, PluginText.Date("2027-01-15T00:00:00Z", culture));
    }

    /** @req UX-I18N-03[badger-jellyfin] */
    [Fact]
    public void FrenchUsesNarrowSpacesTypographicApostrophesAndGuillemets()
    {
        var problems = new List<string>();
        foreach (var (key, language, value) in AllValues().Where(v => v.Language == "fr"))
        {
            if (value.Contains('\'', StringComparison.Ordinal))
            {
                problems.Add($"{key}: straight apostrophe");
            }

            if (Regex.IsMatch(value, @"(?<!\u202f)[;:!?](\s|$)") || Regex.IsMatch(value, @"«(?!\u202f)|(?<!\u202f)»"))
            {
                problems.Add($"{key}: missing narrow no-break space in {value}");
            }
        }

        _output.WriteLine($"{Id} French punctuation problems: {problems.Count}");
        problems.ForEach(p => _output.WriteLine($"{Id} {p}"));
        Assert.Empty(problems);
    }

    /** @req UX-I18N-02[badger-jellyfin] */
    [Fact]
    public void GermanUsesRealUmlautsAndEveryLanguageSaysMediaLibraryKeyRight()
    {
        var problems = AllValues()
            .Where(v => (v.Language == "de" && Regex.IsMatch(v.Value, @"\b\w*(ae|oe|ue)\w*\b") && Regex.IsMatch(v.Value, @"\b(fuer|ueber|loeschen|geloescht|waehle|verfuegbar|Schluessel)\b", RegexOptions.IgnoreCase))
                || Regex.IsMatch(v.Value, @"library key|clé de bibliothèque|Bibliotheksschlüssel|bibliotheeksleutel|clave de la biblioteca", RegexOptions.IgnoreCase))
            .Select(v => $"{v.Key}.{v.Language}: {v.Value}")
            .ToList();
        _output.WriteLine($"{Id} spelling problems: {problems.Count}");
        problems.ForEach(p => _output.WriteLine($"{Id} {p}"));
        Assert.Empty(problems);
    }

    /** @req UX-I18N-02[badger-jellyfin] */
    [Fact]
    public void NoEnglishSentenceIsHardcodedWhereJellyfinShowsIt()
    {
        var hits = new List<string>();
        foreach (var path in Directory.EnumerateFiles(PluginSource(), "*.cs", SearchOption.AllDirectories))
        {
            var relative = Path.GetRelativePath(PluginSource(), path);
            if (relative.StartsWith("Localization", StringComparison.Ordinal) || relative.Contains("obj", StringComparison.Ordinal))
            {
                continue;
            }

            var lines = File.ReadAllLines(path);
            for (var i = 0; i < lines.Length; i++)
            {
                var line = lines[i];
                if (line.TrimStart().StartsWith("//", StringComparison.Ordinal) || line.Contains("_logger.", StringComparison.Ordinal) || !UserFacingSite().IsMatch(line))
                {
                    continue;
                }

                foreach (Match literal in SentenceLiteral().Matches(line))
                {
                    hits.Add($"{relative}:{i + 1}: {literal.Groups["text"].Value}");
                }
            }
        }

        _output.WriteLine($"{Id} hardcoded user-facing English sentences: {hits.Count}");
        hits.ForEach(h => _output.WriteLine($"{Id} {h}"));
        Assert.Empty(hits);
    }
}
