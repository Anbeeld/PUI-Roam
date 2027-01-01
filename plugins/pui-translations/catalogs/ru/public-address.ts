import type { MessagesOf, Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/public-address";

export const catalog = {
	namespace: "pi.public-address",
	locale: "ru",
	messages: {
		kindTitle: "Публичный адрес",
		tickRead: "Читать",
		tickEdit: "Редактировать",
		help: "Имена хостов, на которые этот Pi отвечает помимо localhost. Укажите имя, запросы к которому обратный прокси или туннель перенаправляет на Pi.",
		hosts: "Имена хостов",
		none: "Пока нет.",
		add: "Добавить",
		current: "Эта страница",
		change: (host: string) => `Изменить ${host}`,
		remove: (host: string) => `Удалить ${host}`,
		removeTitle: (host: string) => `Удалить ${host}?`,
		removeText: "Pi перестанет принимать запросы на это имя.",
		removeHere:
			"Эта страница открыта по этому имени и перестанет работать сразу после его удаления. Чтобы продолжить, откройте Pi через localhost или по другому имени хоста.",
		removeAct: "Удалить",
		editTitle: "Изменить имя хоста",
		editText: "Pi перестанет принимать запросы на старое имя.",
		editHere:
			"Эта страница открыта по старому имени и перестанет работать после его изменения. Чтобы продолжить, откройте Pi по новому имени.",
		hostName: "Имя хоста",
		save: "Сохранить",
		cancel: "Отмена",
		others: (hosts: string) => `Другие плагины разрешают: ${hosts}.`,
		onlyLocal: "Pi отклоняет запросы на другие имена хостов. Адрес localhost работает всегда.",
		notHost:
			"Неверное имя хоста. Допустимы буквы, цифры, точки и дефисы. Порт можно указать через двоеточие (example.com:8443).",
		already: "Уже в списке.",
		tooMany: "Не более 32 имён хостов.",
		signInElsewhere: "Войти с другого устройства",
		offerHost:
			"Чтобы открыть этот Pi с других устройств, добавьте сюда имя хоста, запросы к которому обратный прокси или туннель перенаправляет на Pi.",
		offerOpen: "Добавить имя хоста",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
