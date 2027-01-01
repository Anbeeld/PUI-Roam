import { formatNumber, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/search";
import { plural } from "./plural.ts";

export const catalog = {
	namespace: "pi.search",
	locale: "ru",
	messages: {
		searchMessages: "Найти в сообщениях…",
		searchMessagesFor: (query: string) => `Найти «${query}» в сообщениях`,
		messagePlaceholder: "Введите слово или фразу…",
		messageSearchIdle: "Поиск по сообщениям во всех сессиях",
		messageTooLong: (limit: number) =>
			`Максимальная длина запроса — ${formatNumber(limit)} ${plural(limit, "символ", "символа", "символов")}.`,
		searching: "Поиск…",
		messageSearchEmpty: "Подходящих сообщений нет.",
		searchMatches: (count: number) =>
			`${plural(count, "Показан", "Показано", "Показано")} ${formatNumber(count)} ${plural(count, "результат", "результата", "результатов")}`,
		searchUnavailable: "Поиск по сообщениям недоступен.",
		searchRetry: "Повторить",
		sessionName: "Сессия",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
