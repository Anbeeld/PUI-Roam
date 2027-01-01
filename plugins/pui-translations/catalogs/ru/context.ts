import { formatNumber, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/context";
import { plural } from "./plural.ts";

export const catalog = {
	namespace: "pi.context",
	locale: "ru",
	messages: {
		kindTitle: "Инструменты контекста",
		hiddenLine: "Отключено: здесь и на всех вложенных уровнях агентам недоступны инструменты контекста.",
		tickRead: "Видеть, какие инструменты контекста включены",
		tickUse: "Использовать включённые инструменты контекста",
		tickEdit: "Включать и отключать инструменты контекста, менять их настройки",
		toolsNote:
			"Агенты могут искать и читать предыдущие сообщения своего диалога даже после сжатия или передачи контекста.",
		toolSearch: "Искать предыдущие сообщения",
		toolRead: "Читать предыдущие сообщения",
		toolHandoff: "Продолжить работу с новым контекстом",
		toolHandoffLine: "Только по просьбе пользователя.",
		searchLimit: "Лимит результатов по умолчанию",
		searchLimitLine: "Для каждого поиска агенты могут задавать свой лимит.",
		hits: (count: number) => `${formatNumber(count)} ${plural(count, "результат", "результата", "результатов")}`,
		cardSearched: "Выполнил поиск по истории диалога",
		cardSearching: "Поиск по истории диалога",
		cardRead: "Прочитал историю диалога",
		cardReading: "Чтение истории диалога",
		cardHandoff: "Передача контекста",
		cardHandingOff: "Идёт передача контекста",
		cardHandoffTimes: (count: number, place: "first" | "later") =>
			count === 1
				? `${place === "first" ? "Передача" : "передача"} контекста`
				: `${formatNumber(count)} ${plural(count, "передача", "передачи", "передач")} контекста`,
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
