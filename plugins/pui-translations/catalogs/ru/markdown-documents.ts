import { formatNumber, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/markdown-documents";
import { plural } from "./plural.ts";

export const catalog = {
	namespace: "pi.markdown-documents",
	locale: "ru",
	messages: {
		kindTitle: "Документ",
		tickRead: "Читать",
		tickWrite: "Записывать",
		view: "Документ",
		edit: "Редактировать",
		done: "Готово",
		source: "Markdown",
		empty: "Документ пуст.",
		unsaved: "На этом устройстве нельзя сохранить эти комментарии.",
		comment: "Комментировать",
		commentLabel: "Ваш комментарий",
		add: "Добавить",
		cancel: "Отмена",
		comments: (count: number) =>
			`${formatNumber(count)} ${plural(count, "комментарий", "комментария", "комментариев")} к отправке`,
		deleted: "Текст, к которому относится комментарий, удалён.",
		send: "Отправить",
		clear: "Очистить всё",
		remove: "Удалить",
		tooLarge: "Размер документа превысит 2 МиБ.",
		noSession:
			"Комментарии получает агент сессии, в которой находится документ. Этот документ не входит ни в одну сессию.",
		mayNotSend: "Вы не можете отправлять сообщения агенту этой сессии.",
		tooLong: "Комментарии слишком длинные, чтобы отправить их все сразу. Отправьте их по частям.",
		cannotAdd:
			"Не удалось добавить комментарий: список комментариев к отправке изменился. Сначала отправьте их или очистите список.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
