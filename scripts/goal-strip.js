import { join } from 'node:path';

// The transcript owns Send and existing notices. Only pui.goals reads goal state.
export const goalStripTarget = {
  rel: join('plugins', 'transcript', 'session-composer.tsx'),
  rules: [
    { from: '\tuseHeld,', to: '\tuseComponent,\n\tuseHeld,', count: 1 },
    {
      from: '\tconst { model, feed, sender, session, conversation } = props;',
      to: `	const { model, feed, sender, session, conversation } = props;
	const GoalStrip = useComponent<Pick<SessionComposerProps, "session" | "conversation"> & Pick<ComposerProps, "send">>({
		name: "pui.goals.strip-v1",
	});`,
      count: 1,
    },
    {
      from: 'header={header}',
      to: 'header={GoalStrip === undefined ? header : <>{header}<GoalStrip session={session} conversation={conversation} send={send} /></>}',
      count: 1,
    },
  ],
};
