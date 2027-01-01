import { native } from "./plugin.ts";

export const messages = native.messages({
  en: {
    copyId: "Copy ID",
    copied: "Session ID copied",
    copyFailed: "Could not copy the session ID. Allow clipboard access and try again.",
  },
  de: {
    copyId: "ID kopieren",
    copied: "Sitzungs-ID kopiert",
    copyFailed: "Die Sitzungs-ID konnte nicht kopiert werden. Erlaube den Zugriff auf die Zwischenablage und versuche es erneut.",
  },
  es: {
    copyId: "Copiar ID",
    copied: "ID de sesión copiado",
    copyFailed: "No se pudo copiar el ID de sesión. Permite el acceso al portapapeles e inténtalo de nuevo.",
  },
  fr: {
    copyId: "Copier l’ID",
    copied: "ID de session copié",
    copyFailed: "Impossible de copier l’ID de session. Autorisez l’accès au presse-papiers et réessayez.",
  },
  ja: {
    copyId: "ID をコピー",
    copied: "セッション ID をコピーしました",
    copyFailed: "セッション ID をコピーできませんでした。クリップボードへのアクセスを許可して、もう一度お試しください。",
  },
  ko: {
    copyId: "ID 복사",
    copied: "세션 ID를 복사했습니다",
    copyFailed: "세션 ID를 복사하지 못했습니다. 클립보드 접근을 허용한 후 다시 시도하세요.",
  },
  ru: {
    copyId: "Копировать ID",
    copied: "Идентификатор сессии скопирован",
    copyFailed: "Не удалось скопировать идентификатор сессии. Разрешите доступ к буферу обмена и повторите попытку.",
  },
  "zh-Hans": {
    copyId: "复制 ID",
    copied: "已复制会话 ID",
    copyFailed: "无法复制会话 ID。请允许访问剪贴板后重试。",
  },
  "zh-Hant": {
    copyId: "複製 ID",
    copied: "已複製工作階段 ID",
    copyFailed: "無法複製工作階段 ID。請允許存取剪貼簿後再試一次。",
  },
});
