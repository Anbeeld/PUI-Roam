import test from "node:test";
import assert from "node:assert/strict";
import { ChordError } from "@earendil-works/pi-roam/v1";
import { checkQuestions, Confirm, Questions, type QuestionSpecValue } from "../contract.ts";
import { labelOf } from "../selection.ts";
import { markdownOf } from "../selection-markdown.ts";
import { ASK_INSTRUCTIONS } from "../tools.ts";

function withDom(run: () => void): void {
	class FakeNode {
		readonly childNodes: FakeNode[] = [];
		parentElement: FakeElement | null = null;
		textContent = "";
		append(...nodes: FakeNode[]): void {
			for (const n of nodes) {
				n.parentElement = this instanceof FakeElement ? this : null;
				this.childNodes.push(n);
			}
			this.textContent = this.childNodes.map((n) => n.textContent).join("");
		}
	}
	class FakeText extends FakeNode {
		readonly data: string;
		constructor(data: string) {
			super();
			this.data = data;
			this.textContent = data;
		}
	}
	class FakeDocumentFragment extends FakeNode {}
	class FakeElement extends FakeNode {
		readonly tagName: string;
		readonly attrs: Record<string, string>;
		constructor(tagName: string, attrs: Record<string, string> = {}) {
			super();
			this.tagName = tagName.toUpperCase();
			this.attrs = attrs;
		}
		matches(selector: string): boolean {
			return selector.split(",").some((part) => {
				const s = part.trim();
				if (s.startsWith("[") && s.endsWith("]")) {
					const inner = s.slice(1, -1);
					const eq = inner.indexOf("=");
					if (eq < 0) return inner in this.attrs;
					const val = inner.slice(eq + 1).replace(/^["']|["']$/g, "");
					return this.attrs[inner.slice(0, eq)] === val;
				}
				return this.tagName === s.toUpperCase();
			});
		}
		querySelector(selector: string): FakeElement | null {
			for (const child of this.childNodes) {
				if (child instanceof FakeElement) {
					if (child.matches(selector)) return child;
					const nested = child.querySelector(selector);
					if (nested) return nested;
				}
			}
			return null;
		}
		closest(selector: string): FakeElement | null {
			let cur: FakeElement | null = this;
			while (cur) {
				if (cur.matches(selector)) return cur;
				cur = cur.parentElement;
			}
			return null;
		}
	}

	const keys = ["Node", "Text", "Element", "DocumentFragment"] as const;
	const saved = new Map<string, PropertyDescriptor | undefined>();
	for (const key of keys) saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
	Object.assign(globalThis, { Node: FakeNode, Text: FakeText, Element: FakeElement, DocumentFragment: FakeDocumentFragment });
	try {
		(globalThis as Record<string, unknown>).__fakeDom = { FakeText, FakeElement, FakeDocumentFragment };
		run();
	} finally {
		delete (globalThis as Record<string, unknown>).__fakeDom;
		for (const key of keys) {
			const prev = saved.get(key);
			if (prev) Object.defineProperty(globalThis, key, prev);
			else delete (globalThis as Record<string, unknown>)[key];
		}
	}
}

type FakeDom = {
	FakeText: new (data: string) => { data: string; textContent: string; parentElement: unknown };
	FakeElement: new (
		tagName: string,
		attrs?: Record<string, string>,
	) => {
		append: (...nodes: unknown[]) => void;
		childNodes: unknown[];
		textContent: string;
		parentElement: unknown;
	};
	FakeDocumentFragment: new () => { append: (...nodes: unknown[]) => void; textContent: string };
};

function makeRange(commonAncestorContainer: unknown, fragment: unknown, text: string): Range {
	return {
		commonAncestorContainer,
		cloneContents: () => fragment,
		toString: () => text,
	} as unknown as Range;
}

test("checkQuestions accepts valid questions and rejects duplicate or reserved labels", () => {
	const valid: QuestionSpecValue[] = [
		{ question: "Pick a color", options: [{ label: "Red" }, { label: "Blue" }] },
		{ question: "Any extra details?" },
	];
	assert.doesNotThrow(() => checkQuestions(valid));

	assert.throws(
		() => checkQuestions([{ question: "Pick", options: [{ label: "Yes" }, { label: " yes " }] }]),
		(err: unknown) =>
			err instanceof ChordError &&
			err.code === "invalid" &&
			err.reason === "args" &&
			/question 1: option labels must be unique/.test(err.message),
	);

	assert.throws(
		() => checkQuestions([valid[0]!, { question: "Pick again", options: [{ label: "A" }, { label: " Other " }] }]),
		(err: unknown) =>
			err instanceof ChordError &&
			err.code === "invalid" &&
			err.reason === "args" &&
			/question 2: "Other"/.test(err.message),
	);
});

test("Questions.validateAnswer enforces count, membership, multiSelect, allowOther, and non-empty answers", () => {
	const validate = Questions.validateAnswer!;
	const single: QuestionSpecValue = { question: "Env?", options: [{ label: "dev" }, { label: "prod" }] };
	const multi: QuestionSpecValue = { question: "Flags?", options: [{ label: "a" }, { label: "b" }], multiSelect: true };
	const noOther: QuestionSpecValue = {
		question: "Strict?",
		options: [{ label: "x" }, { label: "y" }],
		allowOther: false,
	};
	const freeText: QuestionSpecValue = { question: "Name?" };

	assert.doesNotThrow(() =>
		validate(
			{ questions: [single, multi, freeText] },
			{ answers: [{ selected: ["dev"] }, { selected: ["a", "b"] }, { selected: [], other: "alice" }] },
		),
	);
	assert.doesNotThrow(() =>
		validate({ questions: [single] }, { answers: [{ selected: [], other: "staging" }] }),
	);
	assert.throws(
		() => validate({ questions: [single, freeText] }, { answers: [{ selected: ["dev"] }] }),
		/one answer per question/,
	);
	assert.throws(
		() => validate({ questions: [single] }, { answers: [{ selected: ["staging"] }] }),
		/not one of its options/,
	);
	assert.throws(
		() => validate({ questions: [single] }, { answers: [{ selected: ["dev", "prod"] }] }),
		/pick one/,
	);
	assert.throws(
		() => validate({ questions: [noOther] }, { answers: [{ selected: [], other: "z" }] }),
		/no written answer here/,
	);
	assert.throws(
		() => validate({ questions: [freeText] }, { answers: [{ selected: [], other: "   " }] }),
		/unanswered/,
	);
});

test("Questions and Confirm expose expected request metadata", () => {
	assert.equal(Questions.name, "jalco.ask.questions");
	assert.equal(Questions.version, 2);
	assert.equal(Confirm.name, "jalco.ask.confirm");
	assert.equal(Confirm.version, 2);
});

test("labelOf formats selection chip labels", () => {
	assert.equal(labelOf("   \n  "), "…");
	assert.equal(labelOf("```ts\nconst x = 1;\n```\n- first item\n2. second `code`"), "const x = 1; first item second code");
	assert.equal(labelOf("One two three four five six seven eight nine ten eleven"), "One two three four five six seven eight nine…");
});

test("markdownOf converts DOM ranges to markdown and strips non-message chrome", () => {
	withDom(() => {
		const { FakeText, FakeElement, FakeDocumentFragment } = (globalThis as Record<string, unknown>).__fakeDom as FakeDom;

		// Blank selection returns "".
		const emptyFrag = new FakeDocumentFragment();
		assert.equal(markdownOf(makeRange(emptyFrag, emptyFrag, "   \n  ")), "");

		// Partial selection inside a <pre> uses fences longer than any backtick run in the code.
		const pre = new FakeElement("pre");
		const preCode = new FakeElement("code");
		const preText = new FakeText("```js\nconst a = 1;\n```\n");
		preCode.append(preText);
		pre.append(preCode);
		assert.equal(markdownOf(makeRange(preText, new FakeDocumentFragment(), "```js\nconst a = 1;\n```\n")), "````\n```js\nconst a = 1;\n```\n````");

		// Partial selection inside inline <code> wraps with backticks.
		const inlineCode = new FakeElement("code");
		const inlineText = new FakeText(" foo ");
		inlineCode.append(inlineText);
		assert.equal(markdownOf(makeRange(inlineText, new FakeDocumentFragment(), " foo ")), "`foo`");

		// Rich fragment: paragraphs, skipped button/time/svg/aria-hidden, file mention chip, list, inline code, pre block.
		const frag = new FakeDocumentFragment();
		const p = new FakeElement("p");
		const fileChip = new FakeElement("button", { "data-mention-copy": "1" });
		const fileSpan = new FakeElement("span", { "data-mention-type": "pi.files.file" });
		fileSpan.append(new FakeText("server.ts"));
		fileChip.append(fileSpan);
		const copyBtn = new FakeElement("button");
		copyBtn.append(new FakeText("Copy"));
		const stamp = new FakeElement("time");
		stamp.append(new FakeText("12:00"));
		const hidden = new FakeElement("span", { "aria-hidden": "true" });
		hidden.append(new FakeText("icon"));
		const inline = new FakeElement("code");
		inline.append(new FakeText("x()"));
		p.append(new FakeText("See "), fileChip, new FakeText(" and "), inline, copyBtn, stamp, hidden);

		const ul = new FakeElement("ul");
		const li1 = new FakeElement("li");
		li1.append(new FakeText("one"));
		const li2 = new FakeElement("li");
		li2.append(new FakeText("two"));
		ul.append(li1, li2);

		const blockPre = new FakeElement("pre");
		blockPre.append(new FakeText("echo hi\n"));
		frag.append(p, ul, blockPre);

		const md = markdownOf(makeRange(new FakeElement("div"), frag, "See server.ts and x() one two echo hi"));
		assert.equal(md, "See `server.ts` and `x()`\n\n- one\n- two\n\n```\necho hi\n```");
	});
});

test("ASK_INSTRUCTIONS stays compact and carries PUI questioning guidance", () => {
	assert.ok(ASK_INSTRUCTIONS.length < 400, `Expected < 400 chars, got ${ASK_INSTRUCTIONS.length}`);
	assert.match(ASK_INSTRUCTIONS, /Decide technical or low-risk choices without asking/);
	assert.match(ASK_INSTRUCTIONS, /Batch 1-4 independent questions/);
	assert.match(ASK_INSTRUCTIONS, /Never author "Other", "Type something\.", or "Next"/);
	assert.match(ASK_INSTRUCTIONS, /recommended options first with "\(Recommended\)"/i);
	assert.match(ASK_INSTRUCTIONS, /`preview` only on single-select/);
});
