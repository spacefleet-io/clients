import type { ClientUiLanguage } from "@space/shared/i18n";
import { planChangeMessage, type PlanChangeResult, type PlanUnavailableReason } from "@space/shared/billingCheckout";
import { formatAccessDate } from "@space/shared/effectiveAccess";
import { formatLocalizedStorage } from "@space/shared/format";

/** What a plan change says once it is over, written once for the desktop apps. The `{…}` are filled when shown. */
const EN = {
  "plan.endsOn": "Your subscription ends on {date}; your account then moves to the free plan.",
  "plan.unavailable.billingUnknown": "Plan changes are unavailable right now: the app could not reach the billing service. Try again later.",
  "plan.booked": "Booked: your plan changes on {date}, at your next payment.",
  "plan.bookingCancelled": "The booked plan change is cancelled. You keep your current plan.",
  "plan.unchanged": "That is already your plan.",
  "plan.tooLarge": "Your library does not fit that plan. Remove {excess} first, then try again.",
  "plan.tooManyProfiles": "The free plan has one profile, and your account has several. Delete the extra profiles first, then change your plan.",
  "plan.unavailable.renewalPending": "Your renewal payment is being processed. Try again in a few minutes.",
  "plan.result.changed": "Plan updated.",
  "plan.result.paid": "Payment received. Your plan is now active.",
  "plan.result.refused": "Your card was refused. Nothing was charged; try another card.",
  "plan.result.canceled": "Payment cancelled. Nothing was charged.",
  "plan.result.stopped": "Stopped waiting. If you finish the payment, your plan updates as soon as it is confirmed.",
  "plan.result.timeout": "Your payment has not been confirmed yet. Your plan updates as soon as it is confirmed; come back to this screen in a minute to check.",
  "plan.error.paymentsUnavailable": "Payments are temporarily unavailable. Please try again in a few minutes.",
  "plan.error.checkoutInProgress": "A payment you started is still being processed on the payment page. Finish it there, or wait a few minutes and try again.",
  "plan.error.generic": "Something went wrong. Please try again.",
};

type PlanStringKey = keyof typeof EN;

const TABLES: Record<ClientUiLanguage, Record<PlanStringKey, string>> = {
  en: EN,
  fr: {
    "plan.endsOn": "Votre abonnement prend fin le {date}\u202f; votre compte passe ensuite à l’offre gratuite.",
    "plan.unavailable.billingUnknown": "Les changements d’offre sont indisponibles pour le moment\u202f: l’application n’a pas pu joindre le service de facturation. Réessayez plus tard.",
    "plan.booked": "C’est noté\u202f: votre offre change le {date}, à votre prochain paiement.",
    "plan.bookingCancelled": "Le changement d’offre prévu est annulé. Vous gardez votre offre actuelle.",
    "plan.unchanged": "C’est déjà votre offre.",
    "plan.tooLarge": "Votre bibliothèque ne tient pas dans cette offre. Supprimez d’abord {excess}, puis réessayez.",
    "plan.tooManyProfiles": "L’offre gratuite comprend un seul profil, et votre compte en a plusieurs. Supprimez d’abord les profils en trop, puis changez d’offre.",
    "plan.unavailable.renewalPending": "Le paiement de votre renouvellement est en cours. Réessayez dans quelques minutes.",
    "plan.result.changed": "Offre mise à jour.",
    "plan.result.paid": "Paiement reçu. Votre offre est maintenant active.",
    "plan.result.refused": "Votre carte a été refusée. Rien n’a été débité\u202f; essayez une autre carte.",
    "plan.result.canceled": "Paiement annulé. Rien n’a été débité.",
    "plan.result.stopped": "Attente arrêtée. Si vous terminez le paiement, votre offre sera mise à jour dès qu’il sera confirmé.",
    "plan.result.timeout": "Votre paiement n’est pas encore confirmé. Votre offre sera mise à jour dès qu’il sera confirmé\u202f; revenez sur cet écran dans une minute pour vérifier.",
    "plan.error.paymentsUnavailable": "Les paiements sont momentanément indisponibles. Réessayez dans quelques minutes.",
    "plan.error.checkoutInProgress": "Un paiement que vous avez commencé est toujours en cours sur la page de paiement. Terminez-le là-bas, ou attendez quelques minutes et réessayez.",
    "plan.error.generic": "Une erreur est survenue. Réessayez.",
  },
  nl: {
    "plan.endsOn": "Je abonnement eindigt op {date}; daarna gaat je account naar het gratis abonnement.",
    "plan.unavailable.billingUnknown": "Je abonnement wijzigen kan nu niet: de app kon de betaaldienst niet bereiken. Probeer het later opnieuw.",
    "plan.booked": "Geboekt: je abonnement wijzigt op {date}, bij je volgende betaling.",
    "plan.bookingCancelled": "De geboekte wijziging is geannuleerd. Je houdt je huidige abonnement.",
    "plan.unchanged": "Dat is al je abonnement.",
    "plan.tooLarge": "Je bibliotheek past niet in dat abonnement. Verwijder eerst {excess} en probeer het opnieuw.",
    "plan.tooManyProfiles": "Het gratis abonnement heeft één profiel en je account heeft er meer. Verwijder eerst de extra profielen en wijzig daarna je abonnement.",
    "plan.unavailable.renewalPending": "De betaling voor je verlenging wordt verwerkt. Probeer het over een paar minuten opnieuw.",
    "plan.result.changed": "Abonnement bijgewerkt.",
    "plan.result.paid": "Betaling ontvangen. Je abonnement is nu actief.",
    "plan.result.refused": "Je kaart is geweigerd. Er is niets afgeschreven; probeer een andere kaart.",
    "plan.result.canceled": "Betaling geannuleerd. Er is niets afgeschreven.",
    "plan.result.stopped": "Gestopt met wachten. Als je de betaling afrondt, wordt je abonnement bijgewerkt zodra die is bevestigd.",
    "plan.result.timeout": "Je betaling is nog niet bevestigd. Je abonnement wordt bijgewerkt zodra die is bevestigd; kom over een minuut terug naar dit scherm om te kijken.",
    "plan.error.paymentsUnavailable": "Betalingen zijn tijdelijk niet beschikbaar. Probeer het over een paar minuten opnieuw.",
    "plan.error.checkoutInProgress": "Een betaling die je bent begonnen wordt nog verwerkt op de betaalpagina. Rond die daar af, of wacht een paar minuten en probeer het opnieuw.",
    "plan.error.generic": "Er ging iets mis. Probeer het opnieuw.",
  },
  de: {
    "plan.endsOn": "Dein Abo endet am {date}; danach wechselt dein Konto in den kostenlosen Tarif.",
    "plan.unavailable.billingUnknown": "Tarifwechsel sind gerade nicht möglich: Die App hat den Abrechnungsdienst nicht erreicht. Versuche es später erneut.",
    "plan.booked": "Vorgemerkt: Dein Tarif ändert sich am {date}, mit deiner nächsten Zahlung.",
    "plan.bookingCancelled": "Die vorgemerkte Tarifänderung ist storniert. Du behältst deinen aktuellen Tarif.",
    "plan.unchanged": "Das ist bereits dein Tarif.",
    "plan.tooLarge": "Deine Bibliothek passt nicht in diesen Tarif. Entferne zuerst {excess} und versuche es erneut.",
    "plan.tooManyProfiles": "Der kostenlose Tarif hat ein Profil, dein Konto hat mehrere. Lösche zuerst die überzähligen Profile und ändere dann deinen Tarif.",
    "plan.unavailable.renewalPending": "Die Zahlung für deine Verlängerung wird gerade bearbeitet. Versuche es in ein paar Minuten erneut.",
    "plan.result.changed": "Tarif aktualisiert.",
    "plan.result.paid": "Zahlung erhalten. Dein Tarif ist jetzt aktiv.",
    "plan.result.refused": "Deine Karte wurde abgelehnt. Es wurde nichts berechnet; versuche es mit einer anderen Karte.",
    "plan.result.canceled": "Zahlung abgebrochen. Es wurde nichts berechnet.",
    "plan.result.stopped": "Warten beendet. Wenn du die Zahlung abschließt, wird dein Tarif aktualisiert, sobald sie bestätigt ist.",
    "plan.result.timeout": "Deine Zahlung ist noch nicht bestätigt. Dein Tarif wird aktualisiert, sobald sie bestätigt ist; schau in einer Minute wieder auf diesen Bildschirm.",
    "plan.error.paymentsUnavailable": "Zahlungen sind vorübergehend nicht möglich. Versuche es in ein paar Minuten erneut.",
    "plan.error.checkoutInProgress": "Eine begonnene Zahlung wird auf der Zahlungsseite noch bearbeitet. Schließe sie dort ab oder warte ein paar Minuten und versuche es erneut.",
    "plan.error.generic": "Etwas ist schiefgelaufen. Bitte versuche es erneut.",
  },
  es: {
    "plan.endsOn": "Tu suscripción termina el {date}; después tu cuenta pasa al plan gratuito.",
    "plan.unavailable.billingUnknown": "Ahora mismo no se puede cambiar de plan: la app no pudo conectar con el servicio de facturación. Vuelve a intentarlo más tarde.",
    "plan.booked": "Programado: tu plan cambia el {date}, con tu próximo pago.",
    "plan.bookingCancelled": "El cambio de plan programado se canceló. Conservas tu plan actual.",
    "plan.unchanged": "Ese ya es tu plan.",
    "plan.tooLarge": "Tu biblioteca no cabe en ese plan. Elimina primero {excess} y vuelve a intentarlo.",
    "plan.tooManyProfiles": "El plan gratuito tiene un solo perfil y tu cuenta tiene varios. Elimina primero los perfiles que sobran y después cambia de plan.",
    "plan.unavailable.renewalPending": "Se está procesando el pago de tu renovación. Vuelve a intentarlo en unos minutos.",
    "plan.result.changed": "Plan actualizado.",
    "plan.result.paid": "Pago recibido. Tu plan ya está activo.",
    "plan.result.refused": "Tu tarjeta fue rechazada. No se cobró nada; prueba con otra tarjeta.",
    "plan.result.canceled": "Pago cancelado. No se cobró nada.",
    "plan.result.stopped": "Dejaste de esperar. Si terminas el pago, tu plan se actualiza en cuanto se confirme.",
    "plan.result.timeout": "Tu pago todavía no se ha confirmado. Tu plan se actualiza en cuanto se confirme; vuelve a esta pantalla en un minuto para comprobarlo.",
    "plan.error.paymentsUnavailable": "Los pagos no están disponibles temporalmente. Vuelve a intentarlo en unos minutos.",
    "plan.error.checkoutInProgress": "Un pago que iniciaste todavía se está procesando en la página de pago. Termínalo allí o espera unos minutos y vuelve a intentarlo.",
    "plan.error.generic": "Algo salió mal. Vuelve a intentarlo.",
  },
};

/** The table's sentences, to spread into an app's own strings. */
export const planStrings = (language: ClientUiLanguage): Record<PlanStringKey, string> => TABLES[language];

/** Why no plan can be chosen now, in words. */
export const planUnavailableText = (language: ClientUiLanguage, reason: PlanUnavailableReason): string =>
  TABLES[language][reason === "billing_unknown" ? "plan.unavailable.billingUnknown" : "plan.unavailable.renewalPending"];

/** What happened, in words, for a finished plan change (which message: the shared `planChangeMessage`). */
export const planResultText = (language: ClientUiLanguage, result: PlanChangeResult): string => {
  const texts = TABLES[language];
  const dated = (key: PlanStringKey, at: Parameters<typeof formatAccessDate>[0]): string => {
    const date = formatAccessDate(at, language);
    return date ? texts[key].replace("{date}", date) : texts["plan.result.changed"];
  };
  const message = planChangeMessage(result);
  switch (message.id) {
    case "changed":
      return texts["plan.result.changed"];
    case "paid":
      return texts["plan.result.paid"];
    case "refused":
      return texts["plan.result.refused"];
    case "canceled":
      return texts["plan.result.canceled"];
    case "endsAt":
      return dated("plan.endsOn", message.effectiveAt);
    case "booked":
      return dated("plan.booked", message.effectiveAt);
    case "bookingCancelled":
      return texts["plan.bookingCancelled"];
    case "unchanged":
      return texts["plan.unchanged"];
    case "tooLarge":
      return texts["plan.tooLarge"].replace("{excess}", formatLocalizedStorage(message.excessBytes, language));
    case "tooManyProfiles":
      return texts["plan.tooManyProfiles"];
    case "stopped":
      return texts["plan.result.stopped"];
    case "timeout":
      return texts["plan.result.timeout"];
    case "unavailable":
      return planUnavailableText(language, message.reason);
    case "paymentsUnavailable":
      return texts["plan.error.paymentsUnavailable"];
    case "checkoutInProgress":
      return texts["plan.error.checkoutInProgress"];
    case "generic":
      return texts["plan.error.generic"];
  }
};
