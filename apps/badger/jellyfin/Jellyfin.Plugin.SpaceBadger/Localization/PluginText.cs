using System.Globalization;

namespace Jellyfin.Plugin.SpaceBadger.Localization;

/// <summary>
/// UX-I18N-02: every text the plugin shows outside its settings page (plugin list, dashboard task, activity log,
/// on-screen messages, generated metadata, the service status lines) in the five app languages. Jellyfin has no
/// per-user language on the server side, so these follow the server's display language (Dashboard > General).
/// French uses U+202F before ; : ! ? and inside « » (UX-I18N-03).
/// </summary>
public static class PluginText
{
    /// <summary>The languages every text exists in; anything else falls back to English.</summary>
    public static readonly string[] Languages = { "en", "fr", "nl", "de", "es" };

    /// <summary>One text in en, fr, nl, de and es. Placeholders are <c>{0}</c>, <c>{1}</c>, ... in every language.</summary>
    public sealed record Entry(string En, string Fr, string Nl, string De, string Es)
    {
        public string In(string language) => language switch
        {
            "fr" => Fr,
            "nl" => Nl,
            "de" => De,
            "es" => Es,
            _ => En,
        };
    }

    public static readonly IReadOnlyDictionary<string, Entry> Texts = new Dictionary<string, Entry>
    {
        ["pluginDescription"] = new(
            "Plays your encrypted Badger library in Jellyfin.",
            "Lit votre médiathèque Badger chiffrée dans Jellyfin.",
            "Speelt je versleutelde Badger-mediatheek af in Jellyfin.",
            "Spielt deine verschlüsselte Badger-Mediathek in Jellyfin ab.",
            "Reproduce tu mediateca cifrada de Badger en Jellyfin."),
        ["taskName"] = new(
            "Sync Badger library",
            "Synchroniser la bibliothèque Badger",
            "Badger-bibliotheek synchroniseren",
            "Badger-Mediathek synchronisieren",
            "Sincronizar la biblioteca de Badger"),
        ["taskDescription"] = new(
            "Regenerates the Badger shortcut library and pulls resume positions from Badger.",
            "Recrée la bibliothèque de raccourcis Badger et récupère les reprises de lecture depuis Badger.",
            "Maakt de Badger-snelkoppelingenbibliotheek opnieuw aan en haalt hervatposities op uit Badger.",
            "Erstellt die Badger-Verknüpfungsmediathek neu und holt die Fortsetzungspunkte aus Badger.",
            "Vuelve a crear la biblioteca de accesos directos de Badger y trae los puntos de reanudación desde Badger."),
        ["unpaidTitle"] = new(
            "Badger subscription unpaid",
            "Abonnement Badger impayé",
            "Badger-abonnement niet betaald",
            "Badger-Abo nicht bezahlt",
            "Suscripción a Badger sin pagar"),
        ["unpaidMessage"] = new(
            "Your Badger subscription is unpaid, so playback is paused.",
            "Votre abonnement Badger n’est pas payé, la lecture est donc en pause.",
            "Je Badger-abonnement is niet betaald, dus het afspelen is gepauzeerd.",
            "Dein Badger-Abo ist nicht bezahlt, deshalb ist die Wiedergabe pausiert.",
            "Tu suscripción a Badger no está pagada, así que la reproducción está en pausa."),
        ["unpaidMessageDate"] = new(
            "Your Badger subscription is unpaid, so playback is paused. Your media will be removed on {0} unless you pay.",
            "Votre abonnement Badger n’est pas payé, la lecture est donc en pause. Vos médias seront supprimés le {0} si vous ne payez pas.",
            "Je Badger-abonnement is niet betaald, dus het afspelen is gepauzeerd. Je media worden op {0} verwijderd als je niet betaalt.",
            "Dein Badger-Abo ist nicht bezahlt, deshalb ist die Wiedergabe pausiert. Deine Medien werden am {0} entfernt, wenn du nicht bezahlst.",
            "Tu suscripción a Badger no está pagada, así que la reproducción está en pausa. Tus contenidos se eliminarán el {0} si no pagas."),
        ["unpaidOverview"] = new(
            "Playback is paused. Media is removed unless the subscription is paid.",
            "La lecture est en pause. Les médias seront supprimés si l’abonnement n’est pas payé.",
            "Het afspelen is gepauzeerd. De media worden verwijderd als het abonnement niet wordt betaald.",
            "Die Wiedergabe ist pausiert. Die Medien werden entfernt, wenn das Abo nicht bezahlt wird.",
            "La reproducción está en pausa. Los contenidos se eliminarán si no se paga la suscripción."),
        ["unpaidOverviewDate"] = new(
            "Playback is paused. Media is removed on {0} unless the subscription is paid.",
            "La lecture est en pause. Les médias seront supprimés le {0} si l’abonnement n’est pas payé.",
            "Het afspelen is gepauzeerd. De media worden op {0} verwijderd als het abonnement niet wordt betaald.",
            "Die Wiedergabe ist pausiert. Die Medien werden am {0} entfernt, wenn das Abo nicht bezahlt wird.",
            "La reproducción está en pausa. Los contenidos se eliminarán el {0} si no se paga la suscripción."),
        ["profileDeletedTitle"] = new(
            "Badger profile deleted",
            "Profil Badger supprimé",
            "Badger-profiel verwijderd",
            "Badger-Profil gelöscht",
            "Perfil de Badger eliminado"),
        ["profileNotPickedTitle"] = new(
            "Badger profile not picked",
            "Profil Badger pas encore choisi",
            "Badger-profiel nog niet gekozen",
            "Badger-Profil noch nicht gewählt",
            "Perfil de Badger sin elegir"),
        ["profileDeletedNamed"] = new(
            "The Badger profile {0} was deleted. Resume positions and watched marks stop syncing until you pick a profile in the Badger plugin settings.",
            "Le profil Badger {0} a été supprimé. Les reprises de lecture et les marques «\u202fvu\u202f» ne se synchronisent plus tant que vous n’avez pas choisi un profil dans les réglages de l’extension Badger.",
            "Het Badger-profiel {0} is verwijderd. Hervatposities en bekeken-markeringen worden niet meer gesynchroniseerd tot je een profiel kiest in de instellingen van de Badger-plug-in.",
            "Das Badger-Profil {0} wurde gelöscht. Fortsetzungspunkte und Gesehen-Markierungen werden nicht mehr synchronisiert, bis du in den Einstellungen des Badger-Plugins ein Profil wählst.",
            "Se eliminó el perfil de Badger {0}. Los puntos de reanudación y las marcas de visto dejan de sincronizarse hasta que elijas un perfil en los ajustes del complemento de Badger."),
        ["profileDeleted"] = new(
            "The Badger profile this server followed was deleted. Resume positions and watched marks stop syncing until you pick a profile in the Badger plugin settings.",
            "Le profil Badger que suivait ce serveur a été supprimé. Les reprises de lecture et les marques «\u202fvu\u202f» ne se synchronisent plus tant que vous n’avez pas choisi un profil dans les réglages de l’extension Badger.",
            "Het Badger-profiel dat deze server volgde is verwijderd. Hervatposities en bekeken-markeringen worden niet meer gesynchroniseerd tot je een profiel kiest in de instellingen van de Badger-plug-in.",
            "Das Badger-Profil, dem dieser Server gefolgt ist, wurde gelöscht. Fortsetzungspunkte und Gesehen-Markierungen werden nicht mehr synchronisiert, bis du in den Einstellungen des Badger-Plugins ein Profil wählst.",
            "Se eliminó el perfil de Badger que seguía este servidor. Los puntos de reanudación y las marcas de visto dejan de sincronizarse hasta que elijas un perfil en los ajustes del complemento de Badger."),
        ["profileNotPicked"] = new(
            "This Badger account has several profiles. Pick the one this server follows in the Badger plugin settings; nothing syncs until then.",
            "Ce compte Badger a plusieurs profils. Choisissez celui que ce serveur suit dans les réglages de l’extension Badger\u202f; rien ne se synchronise d’ici là.",
            "Dit Badger-account heeft meerdere profielen. Kies in de instellingen van de Badger-plug-in het profiel dat deze server volgt; tot dan wordt er niets gesynchroniseerd.",
            "Dieses Badger-Konto hat mehrere Profile. Wähle in den Einstellungen des Badger-Plugins das Profil, dem dieser Server folgt; bis dahin wird nichts synchronisiert.",
            "Esta cuenta de Badger tiene varios perfiles. Elige en los ajustes del complemento de Badger el que sigue este servidor; hasta entonces no se sincroniza nada."),
        ["updateTitle"] = new(
            "Badger plugin update required",
            "Mise à jour de l’extension Badger nécessaire",
            "Update van de Badger-plug-in nodig",
            "Update des Badger-Plugins erforderlich",
            "Hay que actualizar el complemento de Badger"),
        ["updateBody"] = new(
            "SpaceFleet has been updated. Update the Badger plugin in Jellyfin (Dashboard > Plugins) to keep watching your library. Nothing syncs until then.",
            "SpaceFleet a été mis à jour. Mettez à jour l’extension Badger dans Jellyfin (Tableau de bord > Extensions) pour continuer à regarder votre médiathèque. Rien ne se synchronise d’ici là.",
            "SpaceFleet is bijgewerkt. Werk de Badger-plug-in bij in Jellyfin (Dashboard > Plug-ins) om je mediatheek te blijven bekijken. Tot dan wordt er niets gesynchroniseerd.",
            "SpaceFleet wurde aktualisiert. Aktualisiere das Badger-Plugin in Jellyfin (Dashboard > Plugins), um deine Mediathek weiter anzusehen. Bis dahin wird nichts synchronisiert.",
            "SpaceFleet se ha actualizado. Actualiza el complemento de Badger en Jellyfin (Panel de control > Complementos) para seguir viendo tu mediateca. Hasta entonces no se sincroniza nada."),
        ["signedOutTitle"] = new(
            "Badger signed out",
            "Déconnecté de Badger",
            "Uitgelogd bij Badger",
            "Von Badger abgemeldet",
            "Sesión de Badger cerrada"),
        ["signedOutOverview"] = new(
            "This server was signed out of Badger ({0}). The library was removed. Pair again from the Badger settings page to bring it back.",
            "Ce serveur a été déconnecté de Badger ({0}). La bibliothèque a été retirée. Associez-le de nouveau depuis la page de réglages Badger pour la retrouver.",
            "Deze server is uitgelogd bij Badger ({0}). De bibliotheek is verwijderd. Koppel opnieuw via de Badger-instellingenpagina om hem terug te krijgen.",
            "Dieser Server wurde von Badger abgemeldet ({0}). Die Mediathek wurde entfernt. Kopple ihn auf der Badger-Einstellungsseite erneut, um sie zurückzubekommen.",
            "Se cerró la sesión de Badger en este servidor ({0}). Se quitó la biblioteca. Vuelve a vincularlo desde la página de ajustes de Badger para recuperarla."),
        ["reasonApi401"] = new(
            "the device was removed from your account",
            "l’appareil a été retiré de votre compte",
            "het apparaat is uit je account verwijderd",
            "das Gerät wurde aus deinem Konto entfernt",
            "el dispositivo se quitó de tu cuenta"),
        ["reasonUserSignout"] = new(
            "you signed out",
            "vous vous êtes déconnecté",
            "je bent uitgelogd",
            "du hast dich abgemeldet",
            "cerraste sesión"),
        ["reasonUnknown"] = new(
            "reason unknown",
            "raison inconnue",
            "reden onbekend",
            "Grund unbekannt",
            "motivo desconocido"),
        ["mediaDeletedTitle"] = new(
            "Badger media deleted",
            "Média Badger supprimé",
            "Badger-media verwijderd",
            "Badger-Medium gelöscht",
            "Contenido de Badger eliminado"),
        ["episodeDeletedTitle"] = new(
            "Badger episode deleted",
            "Épisode Badger supprimé",
            "Badger-aflevering verwijderd",
            "Badger-Folge gelöscht",
            "Episodio de Badger eliminado"),
        ["deletedOverview"] = new(
            "‘{0}’ was deleted in Jellyfin and permanently removed from Badger.",
            "«\u202f{0}\u202f» a été supprimé dans Jellyfin et retiré définitivement de Badger.",
            "‘{0}’ is verwijderd in Jellyfin en definitief uit Badger gehaald.",
            "„{0}“ wurde in Jellyfin gelöscht und endgültig aus Badger entfernt.",
            "“{0}” se borró en Jellyfin y se eliminó para siempre de Badger."),
        ["deleteTagline"] = new(
            "Deleting this permanently removes it from Badger everywhere.",
            "Le supprimer le retire définitivement de Badger, partout.",
            "Als je dit verwijdert, verdwijnt het overal definitief uit Badger.",
            "Wenn du das löschst, wird es überall endgültig aus Badger entfernt.",
            "Si lo borras, se elimina para siempre de Badger en todas partes."),
        ["downloadWaiting"] = new(
            "Waiting to download the Badger service.",
            "En attente du téléchargement du service Badger.",
            "Wacht op het downloaden van de Badger-dienst.",
            "Warte auf den Download des Badger-Dienstes.",
            "Esperando para descargar el servicio de Badger."),
        ["downloadInstalled"] = new(
            "Badger service {0} ({1}) is installed and checked.",
            "Le service Badger {0} ({1}) est installé et vérifié.",
            "Badger-dienst {0} ({1}) is geïnstalleerd en gecontroleerd.",
            "Badger-Dienst {0} ({1}) ist installiert und geprüft.",
            "El servicio de Badger {0} ({1}) está instalado y comprobado."),
        ["downloading"] = new(
            "Downloading the Badger service {0} ({1}) from {2} …",
            "Téléchargement du service Badger {0} ({1}) depuis {2}…",
            "Badger-dienst {0} ({1}) wordt gedownload van {2} …",
            "Badger-Dienst {0} ({1}) wird von {2} heruntergeladen …",
            "Descargando el servicio de Badger {0} ({1}) desde {2}…"),
        ["downloaded"] = new(
            "Badger service {0} ({1}) downloaded and checked (sha256 {2}…).",
            "Service Badger {0} ({1}) téléchargé et vérifié (sha256 {2}…).",
            "Badger-dienst {0} ({1}) gedownload en gecontroleerd (sha256 {2}…).",
            "Badger-Dienst {0} ({1}) heruntergeladen und geprüft (sha256 {2}…).",
            "Servicio de Badger {0} ({1}) descargado y comprobado (sha256 {2}…)."),
        ["downloadFailed"] = new(
            "The Badger service could not be downloaded.",
            "Le service Badger n’a pas pu être téléchargé.",
            "De Badger-dienst kon niet worden gedownload.",
            "Der Badger-Dienst konnte nicht heruntergeladen werden.",
            "No se pudo descargar el servicio de Badger."),
        ["serviceUnavailable"] = new(
            "The Badger service is not available: {0}",
            "Le service Badger n’est pas disponible\u202f: {0}",
            "De Badger-dienst is niet beschikbaar: {0}",
            "Der Badger-Dienst ist nicht verfügbar: {0}",
            "El servicio de Badger no está disponible: {0}"),
    };

    private static readonly IReadOnlyDictionary<string, string[]> Months = new Dictionary<string, string[]>
    {
        ["en"] = new[] { "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December" },
        ["fr"] = new[] { "janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre" },
        ["nl"] = new[] { "januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december" },
        ["de"] = new[] { "Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember" },
        ["es"] = new[] { "enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre" },
    };

    /// <summary>The app language for a culture name such as "fr-FR" or "de"; English when it is not one of the five.</summary>
    public static string Language(string? culture)
    {
        var language = (culture ?? string.Empty).Split('-', '_')[0].ToLowerInvariant();
        return Array.IndexOf(Languages, language) >= 0 ? language : "en";
    }

    /// <summary>The text for <paramref name="key"/> in the language of <paramref name="culture"/>, with the arguments filled in.</summary>
    public static string Get(string key, string? culture, params object?[] args)
    {
        var text = Texts[key].In(Language(culture));
        return args.Length == 0 ? text : string.Format(CultureInfo.InvariantCulture, text, args);
    }

    /// <summary>
    /// Gets or sets where the server's display language (Dashboard > General) is read from. SidecarSupervisor sets it
    /// once Jellyfin has built it; until then, and in tests, the texts are English.
    /// </summary>
    public static Func<string?> ServerCulture { get; set; } = () => null;

    /// <summary>The text in the server's display language (Dashboard > General), English before the plugin loaded.</summary>
    public static string Server(string key, params object?[] args) => Get(key, ServerCulture(), args);

    /// <summary>A date the way people say it ("15 January 2027", "15 janvier 2027", "15. Januar 2027", "15 de enero de 2027").</summary>
    public static string Date(string? iso, string? culture)
    {
        if (!DateTimeOffset.TryParse(iso, CultureInfo.InvariantCulture, DateTimeStyles.AssumeUniversal, out var parsed))
        {
            return iso ?? string.Empty;
        }

        var date = parsed.UtcDateTime;
        var language = Language(culture);
        var month = Months[language][date.Month - 1];
        return language switch
        {
            "de" => $"{date.Day}. {month} {date.Year}",
            "es" => $"{date.Day} de {month} de {date.Year}",
            _ => $"{date.Day} {month} {date.Year}",
        };
    }
}
