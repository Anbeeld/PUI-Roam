import type { MessagesOf, Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/auth";

export const catalog = {
	namespace: "pi.auth",
	locale: "ru",
	messages: {
		method: "Способ входа",
		openProvider: (provider: string) => `Открыть ${provider} для входа`,
		copy: "Копировать",
		copied: "Скопировано",
		scanOther: "Или отсканируйте код телефоном, чтобы войти на нём",
		scanLabel: (provider: string) => `QR-код для входа в ${provider}`,
		submit: "Продолжить",
		show: "Показать",
		hide: "Скрыть",
		working: "Выполняется вход…",
		done: "Вход выполнен",
		tryAgain: "Попробовать снова",
		otherWay: "Войти другим способом",
		cancel: "Отмена",
		noSignIn: "Здесь нельзя войти в аккаунт этого провайдера.",
		signIn: "Войти",
		doesntWork: "Не получается?",
		pasteEndedOn: "Вставьте адрес страницы, на которую вас перенаправили",
		pasteReturn: (address: string) =>
			`После входа браузер не сможет загрузить страницу (${address}). Скопируйте её адрес и вставьте сюда.`,
		chooseMethod: "Как вы хотите войти?",
		withBrowser: "Войти через браузер",
		pasteCode: "Вместо этого вставить код",
		codeElsewhere: "Использовать код на другом устройстве",
		enterpriseAddress: "Ваш адрес GitHub Enterprise. Для github.com оставьте поле пустым.",
		pasteProviderCode: (provider: string) =>
			`Войдите на открывшейся странице и вставьте код, который покажет ${provider}.`,
		pasteAddress: "Если после входа страница не откроется, скопируйте её адрес и вставьте сюда.",
		finishing: "Завершается вход…",
		waitingForYou: "Ожидание входа…",
		enablingModels: "Подключаем ваши модели…",
		enablingAccess: (provider: string) => `Включаем доступ к API ${provider}…`,
		failed: "Не удалось войти.",
		failedTo: (provider: string) => `Не удалось войти в ${provider}.`,
		olderCode: "Это код от предыдущей попытки входа. Попробуйте ещё раз и вставьте новый код.",
		olderAddress:
			"Это адрес от предыдущей попытки входа. Попробуйте ещё раз и вставьте адрес страницы, на которую вас перенаправит браузер.",
		noCode: (provider: string) => `Во вставленном тексте нет кода. Вставьте код, который показывает ${provider}.`,
		noCodeInAddress: (provider: string) =>
			`В этом адресе нет кода от ${provider}. Вставьте полный адрес страницы, на которую вас перенаправили после входа.`,
		wholeAddress: "Вставьте полный адрес страницы, на которую вас перенаправил браузер.",
		otherAddress: "Это адрес другой страницы. Вставьте адрес страницы, на которую вас перенаправили после входа.",
		portTaken: (provider: string) =>
			`На этом Pi уже начат вход в ${provider}. Завершите или отмените его и попробуйте снова.`,
		notEnterprise: "Это не адрес GitHub Enterprise. Введите адрес вида company.ghe.com или оставьте поле пустым.",
		codeRanOut: "Срок действия кода истёк до завершения входа. Попробуйте снова, чтобы получить новый код.",
		clockDrift: (provider: string) =>
			`Срок действия кода истёк до подтверждения входа со стороны ${provider}. Проверьте время на этом Pi и попробуйте войти снова.`,
		declined: (provider: string) => `Запрос на вход в ${provider} отклонён. Попробуйте войти снова.`,
		cancelled: "Вход отменён.",
		slowAnswer: (provider: string) => `Время ожидания ответа от ${provider} истекло. Попробуйте войти снова.`,
		noCodeSignIn: (provider: string) => `Здесь ${provider} не поддерживает вход по коду. Войдите через браузер.`,
		noApiKey: (provider: string) =>
			`Pi не получил ключ API от ${provider}. Завершите настройку аккаунта у провайдера и попробуйте снова.`,
		notAccepted: (provider: string) => `Провайдер ${provider} не разрешил вход. Попробуйте войти снова.`,
		notCompleted: (provider: string) => `Вход в ${provider} не завершён. Попробуйте войти снова.`,
		refused: (provider: string) => `Провайдер ${provider} отказал во входе.`,
		notUnderstood: (provider: string) => `Pi не удалось распознать ответ от ${provider}. Попробуйте позже.`,
		unreachable: (provider: string) =>
			`Pi не удалось связаться с ${provider}. Проверьте подключение этого Pi к сети и попробуйте снова.`,
		expired: "Время на вход истекло.",
		stopped: "Вход прерван. Попробуйте войти снова.",
		noAttempt: "Запрос на вход создан другим пользователем, уже использован или просрочен. Попробуйте войти снова.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
