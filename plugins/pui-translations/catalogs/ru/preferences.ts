import type { MessagesOf, Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/preferences";

export const catalog = {
	namespace: "pi.preferences",
	locale: "ru",
	messages: {
		saveFailed: "Не удалось сохранить предпочтения. Попробуйте ещё раз.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
