import type { InspectMetric, InspectTrigger, InspectVerdict, SceneLabel } from '../src/sse/protocol.ts';
import type { Locale } from './modelRouter.ts';

/**
 * Every sentence the loop inspector writes for a person, in English and
 * Japanese. The server does not know the language of the screen, so the
 * language is the one the user writes their own answers and memos in.
 */

/** Japanese when any of what the user wrote has kana in it; English otherwise. */
export const localeOf = (texts: readonly string[]): Locale => (texts.some((t) => /[぀-ヿ]/.test(t)) ? 'ja' : 'en');

/** The user's choices, offered in this order in both languages. */
export const HUMAN_CHOICES = ['keep', 'fix', 'remove'] as const;
export type HumanChoice = (typeof HUMAN_CHOICES)[number];

/** What the user wrote soon after a chance, by the kind of writing. */
type AfterKind = 'answer' | 'node' | 'request' | 'memo';

interface InspectionText {
  metric: Record<InspectMetric, string>;
  why: Record<InspectTrigger['reason'], string>;
  choices: Record<HumanChoice, string>;
  verdicts: Record<InspectVerdict, string>;
  labels: Record<SceneLabel, string>;
  title: (name: string) => string;
  objectiveTitle: (name: string) => string;
  setBy: (target: string) => string;
  doneWhen: string;
  constraint: string;
  hypothesisTitle: (name: string) => string;
  hypothesisSummary: string;
  actionTitle: (name: string) => string;
  actionSummary: string;
  evidenceTitle: (uses: number, opportunities: number) => string;
  evidenceSource: string;
  counts: { heading: string; count: string; chances: string; used: string; read: string; usedInRead: string; unusedInRead: string };
  journeys: string;
  scenes: string;
  noScenes: string;
  used: string;
  unused: string;
  judgeFrom: string;
  /** How often it was used, as a sentence. */
  tally: (uses: number, opportunities: number) => string;
  ask: (name: string, why: string, tally: string) => string;
  /** Wording for a metric that general sentences about chances and uses would not fit. */
  special: Partial<Record<InspectMetric, { why?: Partial<Record<InspectTrigger['reason'], string>>; tally: (uses: number, opportunities: number) => string; evidenceTitle: (uses: number, opportunities: number) => string }>>;
  verdictTitle: (verdict: string) => string;
  verdictSource: string;
  verdictTable: [string, string];
  verdictEdge: string;
  askAgain: (picked: string | undefined, verdict: string, nodeId: string) => string;
  agentAsk: (input: { picked?: string; text?: string; verdict: string; nodeId: string; target?: string }) => string;
  scene: {
    since: (title: string, updated: number, viewed: number, list: boolean) => string;
    after: (kind: AfterKind, text: string) => string;
    draft: (ask: string, draft: string, answer: string | undefined) => string;
    form: (title: string, used: boolean) => string;
    exported: (title: string, used: boolean) => string;
    asked: (title: string, ask: string, minutes: number | undefined) => string;
    closed: (title: string, ask: string, recorded: boolean) => string;
  };
}

const en: InspectionText = {
  metric: { 'since-review': 'Changes reviewed', 'draft-match': 'Draft matches', 'new-investigation': 'New investigations from overview', 'markdown-export': 'Markdown exports', 'answer-day': 'Questions answered within a day', 'request-result': 'Requests closed with a result' },
  why: {
    'due-count': 'It reached the number of chances set for inspection.',
    'due-date': 'It reached its scheduled inspection date.',
    unused: 'It had chances in the last week, but was never used.',
    declined: 'It was used less often in the last week than in the week before.',
  },
  choices: { keep: 'Keep', fix: 'Fix', remove: 'Remove' },
  verdicts: { keep: 'keep', fix: 'fix', remove: 'remove', extend: 'keep watching' },
  labels: { kept: 'kept', reverted: 'reverted', redone: 'redone', unused: 'unused' },
  title: (name) => `Inspection: ${name}`,
  objectiveTitle: (name) => `Decide whether to keep, fix, or remove "${name}"`,
  setBy: (target) => `Inspection schedule set by ${target}.`,
  doneWhen: 'The user has chosen Keep, Fix, or Remove, and that choice has been carried out.',
  constraint: 'Opened automatically as a proposal. Do not start work until the user chooses.',
  hypothesisTitle: (name) => `"${name}" does what it was built for`,
  hypothesisSummary: 'To be judged from the counts and scenes in the evidence.',
  actionTitle: (name) => `Choose what happens to "${name}"`,
  actionSummary: 'The user chooses from the counts and scenes in the evidence. The inspector withholds its verdict until they decide.',
  evidenceTitle: (uses, opportunities) => `Used in ${uses} of ${opportunities} chances`,
  evidenceSource: 'KPI records and event logs, read by the inspector',
  counts: { heading: 'Counts', count: 'Count', chances: 'Chances up to inspection', used: 'Used', read: 'Latest scenes checked', usedInRead: 'Used in those scenes', unusedInRead: 'Not used in those scenes' },
  journeys: 'Journeys served',
  scenes: 'Scenes',
  noScenes: 'No scenes to show.',
  used: 'used',
  unused: 'unused',
  judgeFrom: 'what to judge from',
  tally: (uses, opportunities) => `It was used in ${uses} of ${opportunities} chances`,
  special: {
    'answer-day': {
      why: {
        unused: 'Questions were asked in the last week, but none were answered within a day.',
        declined: 'A smaller share of questions was answered within a day in the last week than in the week before.',
      },
      tally: (uses, opportunities) => `${uses} of ${opportunities} questions were answered within a day`,
      evidenceTitle: (uses, opportunities) => `${uses} of ${opportunities} questions answered within a day`,
    },
    'request-result': {
      why: {
        unused: 'Agents closed requests in the last week, but none of them had a result.',
        declined: 'Agents left a result on a smaller share of the requests they closed in the last week than in the week before.',
      },
      tally: (uses, opportunities) => `Agents left a result on ${uses} of ${opportunities} requests they closed`,
      evidenceTitle: (uses, opportunities) => `${uses} of ${opportunities} closed requests have a result`,
    },
  },
  ask: (name, why, tally) =>
    [
      `What should happen to "${name}"? ${why} ${tally}; the counts and scenes are in the evidence.`,
      '',
      '- Keep: nothing changes. It may be inspected again later.',
      '- Fix: an agent proposes how to fix it and asks for your approval before changing anything.',
      '- Remove: an agent proposes how to remove it and asks for your approval before changing anything.',
    ].join('\n'),
  verdictTitle: (verdict) => `Inspector verdict: ${verdict}`,
  verdictSource: 'Inspector (withheld until the user answered)',
  verdictTable: ['Scene', 'Outcome'],
  verdictEdge: 'verdict',
  askAgain: (picked, verdict, nodeId) => `You ${picked ? `chose "${picked}"` : 'answered in your own words'}. The inspector's verdict was "${verdict}" (reasoning in ${nodeId}). What is your final choice?`,
  agentAsk: ({ picked, text, verdict, nodeId, target }) =>
    [
      picked ? `The user chose ${picked}.` : 'The user answered in their own words.',
      text ? `They wrote: "${text}".` : '',
      `The inspector's verdict was ${verdict} (${nodeId}). If they differ, follow the user's choice.`,
      "Propose a plan and get the user's approval before making changes.",
      target ? `When done, settle ${target} (which triggered this inspection).` : '',
    ]
      .filter(Boolean)
      .join(' '),
  scene: {
    since: (title, updated, viewed, list) => `In "${title}", the user marked ${updated} changed ${updated === 1 ? 'node' : 'nodes'} as seen after opening ${viewed} of them${list ? ', having opened the list of all changes' : ''}.`,
    after: (kind, text) =>
      `Within 30 minutes, they ${{ answer: 'answered a question', node: 'added a node', request: 'asked the agent', memo: 'wrote a memo' }[kind]}: ${text}`,
    draft: (ask, draft, answer) => [`Question: ${ask}`, `Draft: ${draft}`, `The user answered: ${answer ?? '(not recorded)'}`].join('\n'),
    asked: (title, ask, minutes) => `In "${title}", an agent asked: ${ask}\n${minutes === undefined ? 'The user has not answered yet.' : `The user answered after ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`}`,
    closed: (title, ask, recorded) => `In "${title}", the user asked an agent: ${ask}\n${recorded ? 'The agent closed the request and left a result on it.' : 'The agent closed the request without leaving a result.'}`,
    exported: (title, used) => `In "${title}", the user opened the Markdown export menu and ${used ? 'copied or downloaded the Markdown' : 'closed it without exporting'}.`,
    form: (title, used) => `In the overview of "${title}", the user pressed the button to open the new-investigation form and ${used ? 'created an investigation' : 'did not create an investigation'}.`,
  },
};

const ja: InspectionText = {
  metric: { 'since-review': '変更の確認', 'draft-match': '案の一致', 'new-investigation': '概要からの新規調査', 'markdown-export': 'Markdown 出力', 'answer-day': '1 日以内に答えた質問', 'request-result': '結果つきで完了した依頼' },
  why: {
    'due-count': 'あらかじめ決めた検査の回数に達しました。',
    'due-date': '予定していた検査日になりました。',
    unused: 'この 1 週間に使える場面がありましたが、一度も使われませんでした。',
    declined: 'この 1 週間は、その前の週より使われた割合が下がりました。',
  },
  choices: { keep: '残す', fix: '直す', remove: '外す' },
  verdicts: { keep: '残す', fix: '直す', remove: '外す', extend: '様子を見る' },
  labels: { kept: '使われて、結果が残った', reverted: '使われたが、取り消された', redone: '使われたが、別の方法でやり直された', unused: '使われなかった' },
  title: (name) => `検査: ${name}`,
  objectiveTitle: (name) => `「${name}」を残すか、直すか、外すかを決める`,
  setBy: (target) => `検査のタイミングは ${target} で決めたものです。`,
  doneWhen: 'ユーザーが「残す」「直す」「外す」のどれかを選び、その対応が完了している。',
  constraint: '自動で作成された提案です。ユーザーが選ぶまで、作業を始めないでください。',
  hypothesisTitle: (name) => `「${name}」は、作った目的どおりに役立っている`,
  hypothesisSummary: '証拠にある回数と場面から判断します。',
  actionTitle: (name) => `「${name}」をどうするかを選ぶ`,
  actionSummary: '証拠にある回数と場面をもとに選びます。検査役の判定は、ユーザーが選ぶまで伏せています。',
  evidenceTitle: (uses, opportunities) => `使える場面 ${opportunities} 回のうち、使われたのは ${uses} 回`,
  evidenceSource: '検査役が確認した利用状況と操作の記録',
  counts: { heading: '集計', count: '回数', chances: '検査までの使える場面', used: '使われた場面', read: '確認した直近の場面', usedInRead: 'うち、使われた場面', unusedInRead: 'うち、使われなかった場面' },
  journeys: '関わる CUJ',
  scenes: '場面',
  noScenes: '表示できる場面はありません。',
  used: '使われた',
  unused: '使われなかった',
  judgeFrom: '判断の材料',
  tally: (uses, opportunities) => `使える場面 ${opportunities} 回のうち、使われたのは ${uses} 回です。`,
  special: {
    'answer-day': {
      why: {
        unused: 'この 1 週間に質問がありましたが、1 日以内に答えたものはありませんでした。',
        declined: 'この 1 週間は、その前の週より、1 日以内に答えた質問の割合が下がりました。',
      },
      tally: (uses, opportunities) => `質問 ${opportunities} 件のうち、1 日以内に答えたのは ${uses} 件です。`,
      evidenceTitle: (uses, opportunities) => `質問 ${opportunities} 件のうち、1 日以内に答えたのは ${uses} 件`,
    },
    'request-result': {
      why: {
        unused: 'この 1 週間にエージェントが完了させた依頼がありましたが、結果が残ったものはありませんでした。',
        declined: 'この 1 週間は、その前の週より、エージェントが完了させた依頼に結果が残った割合が下がりました。',
      },
      tally: (uses, opportunities) => `エージェントが完了させた依頼 ${opportunities} 件のうち、結果が残ったのは ${uses} 件です。`,
      evidenceTitle: (uses, opportunities) => `完了した依頼 ${opportunities} 件のうち、結果が残ったのは ${uses} 件`,
    },
  },
  ask: (name, why, tally) =>
    [
      `「${name}」をどうするか選んでください。${why}${tally}詳しい回数と場面は証拠で確認できます。`,
      '',
      '- 残す: 何も変えません。後日また検査することがあります。',
      '- 直す: エージェントが直し方の案を出し、承認を得てから変更します。',
      '- 外す: エージェントが外し方の案を出し、承認を得てから外します。',
    ].join('\n'),
  verdictTitle: (verdict) => `検査役の判定: ${verdict}`,
  verdictSource: '検査役（ユーザーの回答まで非公開）',
  verdictTable: ['場面', '結果'],
  verdictEdge: '判定',
  askAgain: (picked, verdict, nodeId) => `先ほどは${picked ? `「${picked}」を選びましたが` : 'テキストで回答しましたが'}、検査役の判定は「${verdict}」でした。理由は ${nodeId} にあります。最終的にどれを選びますか？`,
  agentAsk: ({ picked, text, verdict, nodeId, target }) =>
    [
      picked ? `ユーザーは「${picked}」を選びました。` : 'ユーザーは自分のことばで答えました。',
      text ? `補足: 「${text}」` : '',
      `検査役の判定は「${verdict}」でした。理由は ${nodeId} にあります。食い違うときは、ユーザーの選択に従ってください。`,
      '案を出し、ユーザーの承認をもらってから変更してください。',
      target ? `済んだら、この検査のもとになった ${target} を片付けてください。` : '',
    ]
      .filter(Boolean)
      .join(''),
  scene: {
    since: (title, updated, viewed, list) => `「${title}」で、変更されたノード ${updated} 件のうち ${viewed} 件を開いてから、確認済みにしました。${list ? '変更の一覧も開いていました。' : ''}`,
    after: (kind, text) => `そのあと 30 分以内に${{ answer: '質問に答えました', node: 'ノードを追加しました', request: 'エージェントに依頼しました', memo: 'メモを書きました' }[kind]}: ${text}`,
    draft: (ask, draft, answer) => [`質問: ${ask}`, `下書き: ${draft}`, `ユーザーの回答: ${answer ?? '記録されていません'}`].join('\n'),
    asked: (title, ask, minutes) => `「${title}」で、エージェントが質問しました: ${ask}\n${minutes === undefined ? 'ユーザーはまだ答えていません。' : `ユーザーは ${minutes} 分後に答えました。`}`,
    closed: (title, ask, recorded) => `「${title}」で、ユーザーがエージェントに依頼しました: ${ask}\n${recorded ? 'エージェントは結果を残して依頼を完了させました。' : 'エージェントは結果を残さずに依頼を完了させました。'}`,
    exported: (title, used) => `「${title}」で Markdown 出力のメニューを開き、${used ? 'Markdown をコピーまたはダウンロードしました' : '出力せずに閉じました'}。`,
    form: (title, used) => `「${title}」の概要で、新しい調査の入力欄を開くボタンを押し、${used ? '調査を作成しました' : '調査は作成しませんでした'}。`,
  },
};

export const INSPECTION_TEXT: Record<Locale, InspectionText> = { en, ja };
