// =========================================================
// Kongo-Ticket — Module de Supervision & Journal d'Erreurs
// Capture les erreurs JS / promesses, envoie à Sentry si configuré,
// et conserve un historique local léger pour le diagnostic terrain.
// =========================================================

const STORAGE_LOGS_KEY = 'kongoticket_error_logs_v1';
const MAX_LOGS = 50;

let sentryChargé = false;
let sentryCaptureFn = null;

function lireLogsLocaux() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_LOGS_KEY) || '[]');
  } catch (_) {
    return [];
  }
}

function ecrireLogsLocaux(logs) {
  try {
    localStorage.setItem(STORAGE_LOGS_KEY, JSON.stringify(logs.slice(-MAX_LOGS)));
  } catch (_) {}
}

async function initSentrySiPresent(dsn) {
  if (!dsn || sentryChargé || typeof window === 'undefined') return;
  sentryChargé = true;
  try {
    const Sentry = await import('https://esm.sh/@sentry/browser@8.39.0');
    if (Sentry && typeof Sentry.init === 'function') {
      Sentry.init({
        dsn,
        environment: 'production',
        release: 'kongo-ticket@2.0.0'
      });
      sentryCaptureFn = (err, context = {}) => {
        Sentry.withScope((scope) => {
          Object.entries(context).forEach(([k, v]) => scope.setExtra(k, v));
          if (err instanceof Error) {
            Sentry.captureException(err);
          } else {
            Sentry.captureMessage(String(err));
          }
        });
      };
    }
  } catch (_) {
    // Pas de blocage si le SDK Sentry est inaccessible hors-ligne
  }
}

export function enregistrerErreur(source, erreur, extra = {}) {
  const message = erreur instanceof Error
    ? `${erreur.name}: ${erreur.message}`
    : String(erreur || 'Erreur inconnue');

  const stack = erreur instanceof Error ? (erreur.stack || '') : '';
  const entree = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    date: new Date().toISOString(),
    source: String(source || 'app'),
    message,
    stack: stack.slice(0, 800),
    online: typeof navigator !== 'undefined' ? navigator.onLine : true,
    ua: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 120) : '',
    extra
  };

  const logs = lireLogsLocaux();
  logs.push(entree);
  ecrireLogsLocaux(logs);

  if (typeof sentryCaptureFn === 'function') {
    try {
      sentryCaptureFn(erreur, { source: entree.source, online: entree.online, ...extra });
    } catch (_) {}
  }

  return entree;
}

export function obtenirLogsSupervision() {
  return lireLogsLocaux();
}

export function effacerLogsSupervision() {
  try {
    localStorage.removeItem(STORAGE_LOGS_KEY);
  } catch (_) {}
}

export function demarrerSupervision({ sentryDsn = '' } = {}) {
  if (typeof window === 'undefined') return;

  const dsnEffectif = sentryDsn || window.KONGO_TICKET_SENTRY_DSN || '';
  if (dsnEffectif) {
    initSentrySiPresent(dsnEffectif);
  }

  window.addEventListener('error', (event) => {
    enregistrerErreur('window.error', event.error || event.message, {
      filename: event.filename || '',
      lineno: event.lineno || 0,
      colno: event.colno || 0
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    enregistrerErreur('unhandledrejection', event.reason || 'Promesse rejetée');
  });
                                  }
