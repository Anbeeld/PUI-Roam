import { visibilityPlugin } from "./plugin.ts";

export const messages = visibilityPlugin.messages({
  en: {
    note: "Checked models appear in model pickers for everyone across all sign-ins of this provider.",
    show: (name: string) => `Show ${name} in model pickers for everyone`,
    signIn: "Sign in to read visibility",
    unavailable: "Model provider unavailable",
  },
  de: {
    note: "Ausgewählte Modelle erscheinen für alle in der Modellauswahl, unabhängig vom verwendeten Konto dieses Anbieters.",
    show: (name: string) => `${name} für alle in der Modellauswahl anzeigen`,
    signIn: "Melde dich an, um die Sichtbarkeit zu sehen.",
    unavailable: "Modellanbieter nicht verfügbar",
  },
  es: {
    note: "Los modelos marcados aparecen en el selector de todos los usuarios con cualquier cuenta de este proveedor.",
    show: (name: string) => `Mostrar ${name} en el selector de modelos de todos los usuarios`,
    signIn: "Inicia sesión para ver la visibilidad.",
    unavailable: "Proveedor de modelos no disponible",
  },
  fr: {
    note: "Les modèles cochés figurent dans le sélecteur de tous les utilisateurs, quel que soit le compte utilisé chez ce fournisseur.",
    show: (name: string) => `Afficher ${name} dans le sélecteur de modèles de tout le monde`,
    signIn: "Connectez-vous pour consulter la visibilité.",
    unavailable: "Fournisseur de modèles indisponible",
  },
  ja: {
    note: "チェックしたモデルは、このプロバイダーのどのアカウントでも全員のモデル選択欄に表示されます。",
    show: (name: string) => `全員のモデル選択欄に ${name} を表示`,
    signIn: "表示設定を確認するにはサインインしてください。",
    unavailable: "モデルプロバイダーを利用できません",
  },
  ko: {
    note: "선택한 모델은 이 제공업체의 모든 로그인 계정에서 모든 사용자의 모델 선택기에 표시됩니다.",
    show: (name: string) => `모든 사용자의 모델 선택기에 ${name} 표시`,
    signIn: "표시 설정을 보려면 로그인하세요.",
    unavailable: "모델 제공업체를 이용할 수 없습니다",
  },
  ru: {
    note: "Отмеченные модели видны всем пользователям в списке моделей для всех учётных записей этого провайдера.",
    show: (name: string) => `Показывать ${name} в списке моделей для всех пользователей`,
    signIn: "Войдите, чтобы посмотреть настройки видимости.",
    unavailable: "Провайдер моделей недоступен",
  },
  "zh-Hans": {
    note: "勾选的模型会显示在所有人的模型选择器中，适用于此提供商的所有登录账号。",
    show: (name: string) => `在所有人的模型选择器中显示 ${name}`,
    signIn: "请登录以查看可见性设置。",
    unavailable: "模型提供商不可用",
  },
  "zh-Hant": {
    note: "勾選的模型會顯示在所有人的模型選擇器中，適用於此供應商的所有登入帳號。",
    show: (name: string) => `在所有人的模型選擇器中顯示 ${name}`,
    signIn: "請登入以查看顯示設定。",
    unavailable: "模型供應商無法使用",
  },
});
