import type { MessagesOf, Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/git";

export const catalog = {
	namespace: "pi.git",
	locale: "ru",
	messages: {
		failed: (words: string) => `Ошибка Git: ${words}`,
		badRevision: "Выбранного диапазона больше нет в истории репозитория. Обновите список изменений.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
