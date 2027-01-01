import { formatTime, type MessagesOf, type Translation } from "@earendil-works/pi-roam/v1";
import type { messages } from "@earendil-works/pi-roam/v1/sign-in";

const UNTIL: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

export const catalog = {
	namespace: "pi.sign-in",
	locale: "ru",
	messages: {
		owner: "Ссылка владельца",
		invite: "Ссылка-приглашение",
		link: "Ссылка для входа",
		signingIn: "Выполняется вход…",
		linkUsed: "Ссылка уже использована или срок её действия истёк.",
		stillSignedIn: (name: string) => `Вы уже вошли как ${name}.`,
		nextTime: (address: string) =>
			`В следующий раз откройте Pi по адресу ${address}. В этом браузере повторный вход не понадобится.`,
		continueToPi: "Перейти в Pi",
		yourName: "Ваше имя",
		yourNameHint: "Это имя увидят другие пользователи.",
		join: "Присоединиться",
		refusedInvalid: "Ссылка-приглашение уже использована или недействительна.",
		refusedExpired: "Срок действия ссылки истёк. Попросите отправителя прислать новую.",
		refusedGone: "Места, куда ведёт эта ссылка, больше нет.",
		refusedInviter:
			"Автор ссылки больше не может приглашать сюда пользователей. Попросите новую ссылку у кого-нибудь из участников.",
		refusedGroupGone:
			"Группа, в которую вас пригласили по этой ссылке, больше не существует. Попросите отправителя прислать новую ссылку.",
		linkFailed: "Что-то пошло не так. Обновите страницу, чтобы повторить попытку.",
		ownerNotSignedOut: "Здесь нельзя завершать сеансы владельцев.",
		noAccess: (owner: string) => `У вас нет доступа к этому Pi. Попросите пользователя ${owner} открыть вам доступ.`,
		relayedSignInFailed: "Не удалось войти в этот Pi. Обновите страницу, чтобы повторить попытку.",
		signInAnotherDevice: "Войти на другом устройстве",
		signInAnotherBrowser: "Войти в другом браузере на этом устройстве",
		deviceLinkHint:
			"По одноразовой ссылке можно войти в свой аккаунт в другом браузере или на другом устройстве. Откройте там ссылку или отсканируйте QR-код.",
		deviceLinkHere:
			"По одноразовой ссылке можно войти в свой аккаунт в другом браузере только на этом устройстве. У этого Pi нет имени хоста, доступного с других устройств.",
		newDeviceLink: "Создать новую ссылку",
		deviceLinkOpen: (until: number) =>
			`Откройте ссылку на другом устройстве до ${formatTime(until, UNTIL)}. Она одноразовая и перестанет действовать при создании новой.`,
		deviceLinkLabel: "Ссылка для входа",
		deviceLinkQr: "QR-код со ссылкой для входа",
		deviceLinkOpenHere: (until: number) =>
			`Откройте ссылку в другом браузере на этом устройстве до ${formatTime(until, UNTIL)}. Она одноразовая и перестанет действовать при создании новой.`,
		deviceLinkExpired: "Срок действия ссылки истёк. Создайте новую.",
		copy: "Копировать",
		linkNoAddress:
			"Для ссылки на вход нужен собственный адрес Pi, а эта страница открыта через ретранслятор. Укажите публичный адрес Pi или создайте ссылку на компьютере, где запущен Pi.",
	} satisfies Partial<MessagesOf<typeof messages>>,
} satisfies Translation;
