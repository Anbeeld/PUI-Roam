import type { MessagesOf, Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/docs";

export const catalog = {
	namespace: "pi.docs",
	locale: "ru",
	messages: {
		kindTitle: "Инструменты для документации",
		toolsNote: "Агенты могут обращаться к документации Pi Roam и его плагинов.",
		toolsHidden: "Отключено: здесь и ниже агентам недоступны инструменты для работы с документацией.",
		toolList: "Просматривать список документов и их краткие описания",
		toolRead: "Читать документы и отдельные разделы",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
