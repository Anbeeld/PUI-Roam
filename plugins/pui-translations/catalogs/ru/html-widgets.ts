import { formatNumber, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/html-widgets";
import { plural } from "./plural.ts";

export const catalog = {
	namespace: "pi.html-widgets",
	locale: "ru",
	messages: {
		kindTitle: "Виджет",
		view: "Виджет",
		tickRead: "Читать",
		tickWrite: "Записывать",
		tickSource: "Читать исходный код",
		frameTitle: "Виджет",
		version: (version: number) => `Версия ${formatNumber(version)}`,
		newest: "Последняя версия",
		goToNewest: "Перейти к последней версии",
		errors: (count: number) => `${formatNumber(count)} ${plural(count, "ошибка", "ошибки", "ошибок")}`,
		makeHtml: "HTML",
		makeMissing: "Вставьте HTML-код виджета.",
		noVersion: "Этой версии виджета здесь нет.",
		noSignIn: "Чтобы открыть виджет, войдите в аккаунт.",
		editNotFound: "В виджете нет текста, который нужно заменить.",
		editNotUnique: "Текст, который нужно заменить, встречается в виджете несколько раз.",
		editEmpty: "После этих изменений виджет останется пустым.",
		tooLarge: "Размер виджета превысит 2 МиБ.",
		stateRefused: "Виджет запросил недопустимое изменение состояния.",
		stateTooLarge: "Размер данных о состоянии виджета превысит 1 МиБ.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
