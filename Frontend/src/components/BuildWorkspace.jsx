import { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import MonacoEditor from './MonacoEditor';
import CollaborativeCanvas from './ExcalidrawCanvas';
import { JUDGE0_LANGUAGES } from '../constants/languages';
import { formatTime } from '../utils/time';

const DIFFICULTY_STYLES = {
  easy: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400',
  medium: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
  hard: 'border-red-500/30 bg-red-500/10 text-red-400',
};

const markdownComponents = {
  p: ({ children }) => (
    <p className="mb-3 text-sm leading-6 text-slate-300 last:mb-0">{children}</p>
  ),
  h1: ({ children }) => (
    <h1 className="mb-2 mt-5 text-lg font-black text-white first:mt-0">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-2 mt-4 text-base font-black text-white first:mt-0">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mb-2 mt-4 text-sm font-black uppercase tracking-wide text-slate-200 first:mt-0">
      {children}
    </h3>
  ),
  ul: ({ children }) => (
    <ul className="mb-3 list-disc space-y-1 pl-5 text-sm text-slate-300">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-3 list-decimal space-y-1 pl-5 text-sm text-slate-300">{children}</ol>
  ),
  li: ({ children }) => <li className="leading-6 marker:text-slate-600">{children}</li>,
  strong: ({ children }) => <strong className="font-bold text-slate-100">{children}</strong>,
  em: ({ children }) => <em className="text-slate-200">{children}</em>,
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-semibold text-cyan-400 underline decoration-cyan-500/40 underline-offset-2 hover:text-cyan-300"
    >
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="mb-3 border-l-2 border-slate-700 pl-3 text-sm italic text-slate-400">
      {children}
    </blockquote>
  ),
  hr: () => <hr className="my-4 border-slate-800" />,
  code: ({ className, children }) => {
    const isBlock = Boolean(className?.startsWith('language-')) || String(children).includes('\n');
    if (isBlock) {
      return <code className="font-mono text-xs leading-5 text-slate-300">{children}</code>;
    }
    return (
      <code className="rounded border border-slate-700/60 bg-slate-800/80 px-1.5 py-0.5 font-mono text-[12px] text-amber-300">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="mb-3 overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 scrollbar-thin">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="mb-3 overflow-x-auto rounded-lg border border-slate-800">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-slate-800 bg-slate-900 px-3 py-2 font-black text-slate-300">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border-b border-slate-800/60 px-3 py-2 text-slate-400">{children}</td>
  ),
};

function questionTopicLabel(topic) {
  const normalized = String(topic || '').toLowerCase();
  if (normalized === 'system-design') return 'System Design';
  if (normalized === 'dsa') return 'DSA';
  return topic || 'Challenge';
}

function ProblemSkeleton({ error, onRetry }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
      {error ? (
        <>
          <div className="flex h-11 w-11 items-center justify-center rounded-full border border-red-500/30 bg-red-500/10 text-lg text-red-400">
            !
          </div>
          <div className="space-y-1">
            <p className="text-sm font-black uppercase tracking-wider text-red-400">
              Could not load your problem
            </p>
            <p className="max-w-xs text-xs leading-5 text-slate-500">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="rounded-md border border-slate-700 bg-slate-800 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-slate-200 transition hover:border-slate-600 hover:bg-slate-700"
          >
            Retry request
          </button>
        </>
      ) : (
        <>
          <div className="h-10 w-10 animate-spin rounded-full border-[3px] border-slate-800 border-t-amber-500" />
          <div className="space-y-1">
            <p className="text-xs font-black uppercase tracking-widest text-amber-400">
              Preparing your problem
            </p>
            <p className="max-w-xs text-xs leading-5 text-slate-500">
              The arena is generating a private challenge for this round.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function ProblemPanel({ question, questionError, onRetryQuestion }) {
  const [activeTab, setActiveTab] = useState('description');

  if (!question) {
    return <ProblemSkeleton error={questionError} onRetry={onRetryQuestion} />;
  }

  const difficulty = String(question.difficulty || 'medium').toLowerCase();
  const difficultyClass = DIFFICULTY_STYLES[difficulty] || DIFFICULTY_STYLES.medium;
  const isSystemDesign = String(question.topic || '').toLowerCase() === 'system-design';
  const sampleCases = (question.testCases || []).filter((testCase) => !testCase.isHidden);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-800 bg-slate-950/60 px-3">
        <button
          type="button"
          onClick={() => setActiveTab('description')}
          className={`relative px-3 py-3 text-[10px] font-black uppercase tracking-widest transition ${
            activeTab === 'description'
              ? 'text-white after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-amber-500'
              : 'text-slate-500 hover:text-slate-300'
          }`}
        >
          Description
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('examples')}
          className={`relative px-3 py-3 text-[10px] font-black uppercase tracking-widest transition ${
            activeTab === 'examples'
              ? 'text-white after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-amber-500'
              : 'text-slate-500 hover:text-slate-300'
          }`}
        >
          {isSystemDesign ? 'Checkpoints' : 'Examples'}
          {sampleCases.length > 0 && (
            <span className="ml-1.5 rounded-full bg-slate-800 px-1.5 py-0.5 text-[9px] text-slate-400">
              {sampleCases.length}
            </span>
          )}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 scrollbar-thin">
        {activeTab === 'description' ? (
          <div className="space-y-5">
            <div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className={`rounded border px-2 py-0.5 text-[10px] font-black uppercase tracking-wider ${difficultyClass}`}>
                  {difficulty}
                </span>
                <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-slate-400">
                  {questionTopicLabel(question.topic)}
                </span>
                <span className="ml-auto font-mono text-[10px] uppercase tracking-wider text-slate-600">
                  #{String(question._id || '').slice(-6) || 'private'}
                </span>
              </div>
              <h3 className="text-left text-lg font-black leading-snug text-white">
                {question.title}
              </h3>
            </div>

            <div className="text-left">
              <ReactMarkdown components={markdownComponents}>
                {question.prompt || '_No description provided._'}
              </ReactMarkdown>
            </div>

            {question.constraints && (
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 text-left">
                <p className="mb-2 text-[10px] font-black uppercase tracking-widest text-slate-500">
                  Constraints
                </p>
                <div className="[&_p]:mb-2 [&_p:last-child]:mb-0 [&_code]:text-amber-300">
                  <ReactMarkdown components={markdownComponents}>
                    {question.constraints}
                  </ReactMarkdown>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-800 pt-3 text-[10px] uppercase tracking-wider text-slate-600">
              <span>
                Time limit:{' '}
                <span className="font-mono text-slate-400">
                  {((Number(question.timeLimitMs) || 10000) / 1000).toFixed(0)}s
                </span>
              </span>
              {question.source?.provider && (
                <span>
                  Source:{' '}
                  <span className="font-mono text-slate-400">{question.source.provider}</span>
                </span>
              )}
              {question.source?.url && (
                <a
                  href={question.source.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-cyan-400 hover:text-cyan-300"
                >
                  Open source ↗
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-left">
            {sampleCases.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 p-4 text-xs leading-5 text-slate-500">
                {isSystemDesign
                  ? 'No public design checkpoints were attached to this challenge. Use the description to plan your architecture.'
                  : 'No public examples were attached to this challenge. Use the visible description to derive your own test cases.'}
              </p>
            ) : (
              sampleCases.map((testCase, index) => (
                <div
                  key={`${testCase.input || ''}-${index}`}
                  className="overflow-hidden rounded-lg border border-slate-800 bg-slate-950/70"
                >
                  <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-3 py-1.5">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                      {isSystemDesign ? 'Checkpoint' : 'Example'} {index + 1}
                    </span>
                  </div>
                  <div className="space-y-3 p-3">
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                        Input
                      </span>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-md border border-slate-800 bg-slate-900/60 p-2.5 font-mono text-[11px] leading-5 text-slate-300">
                        {testCase.input || '(empty)'}
                      </pre>
                    </div>
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                        {isSystemDesign ? 'Expected coverage' : 'Output'}
                      </span>
                      <pre className="mt-1 overflow-x-auto whitespace-pre-wrap rounded-md border border-emerald-900/40 bg-emerald-950/20 p-2.5 font-mono text-[11px] leading-5 text-emerald-300">
                        {testCase.expectedOutput || '(empty)'}
                      </pre>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default function BuildWorkspace({
  roomCode,
  currentRound,
  question,
  questionError,
  onRetryQuestion,
  timeLeft,
  hasSubmitted,
  submittedNotice,
  selectedLanguage,
  onLanguageChange,
  onSubmit,
  onLeave,
  onEditorMount,
  onCanvasMount,
  defaultStdin,
}) {
  const [activePane, setActivePane] = useState('problem');
  const isUrgent = timeLeft <= 60;
  const isWarning = !isUrgent && timeLeft <= 300;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 font-mono text-slate-200">
      <header className="flex shrink-0 flex-col gap-3 border-b border-slate-800 bg-[#0b101b] px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-3">
          <div className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-md border border-amber-500/30 bg-amber-500/10 text-sm font-black text-amber-400 sm:flex">
            DB
          </div>
          <div className="min-w-0 text-left">
            <div className="flex items-center gap-2 text-[10px] font-black uppercase tracking-widest text-slate-500">
              <span>Build Phase</span>
              <span className="text-slate-700">/</span>
              <span>Round {currentRound}</span>
              <span className="text-slate-700">/</span>
              <span className="font-mono text-slate-400">{roomCode}</span>
            </div>
            <h2 className="truncate text-sm font-black tracking-tight text-white sm:text-base">
              {question?.title || 'Private build challenge'}
            </h2>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {submittedNotice && (
            <span className="max-w-[180px] truncate rounded border border-emerald-500/20 bg-emerald-500/10 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-emerald-400">
              {submittedNotice}
            </span>
          )}

          <div className="flex items-center gap-2 rounded-md border border-slate-700 bg-slate-950 px-3 py-1.5">
            <span className="hidden text-[9px] font-black uppercase tracking-widest text-slate-600 sm:block">
              Time left
            </span>
            <span
              className={`font-mono text-lg font-black tracking-widest tabular-nums ${
                isUrgent ? 'animate-pulse text-red-400' : isWarning ? 'text-amber-400' : 'text-white'
              }`}
            >
              {formatTime(timeLeft)}
            </span>
          </div>

          <button
            type="button"
            onClick={onSubmit}
            disabled={hasSubmitted}
            className={`rounded-md px-5 py-2 text-[10px] font-black uppercase tracking-widest transition ${
              hasSubmitted
                ? 'cursor-not-allowed border border-slate-800 bg-slate-900 text-slate-600'
                : 'bg-emerald-600 text-white shadow-lg shadow-emerald-950/40 hover:bg-emerald-500 active:scale-[0.98]'
            }`}
          >
            {hasSubmitted ? '✓ Submitted' : 'Submit build'}
          </button>

          <button
            type="button"
            onClick={onLeave}
            className="rounded-md border border-slate-800 bg-slate-900/60 px-3 py-2 text-[10px] font-black uppercase tracking-widest text-slate-500 transition hover:border-red-900 hover:bg-red-950/40 hover:text-red-400"
          >
            Leave
          </button>
        </div>
      </header>

      <div className="flex shrink-0 items-center gap-1 border-b border-slate-800 bg-slate-900/60 px-3 xl:hidden">
        {[
          { id: 'problem', label: 'Problem' },
          { id: 'code', label: 'Code' },
          { id: 'canvas', label: 'Whiteboard' },
        ].map((pane) => (
          <button
            key={pane.id}
            type="button"
            onClick={() => setActivePane(pane.id)}
            className={`relative px-3 py-2.5 text-[10px] font-black uppercase tracking-widest transition ${
              activePane === pane.id
                ? 'text-white after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-amber-500'
                : 'text-slate-500 hover:text-slate-300'
            }`}
          >
            {pane.label}
          </button>
        ))}
        <span className="ml-auto pr-1 text-[9px] font-bold uppercase tracking-wider text-slate-600">
          Isolated workspace
        </span>
      </div>

      <main className="flex min-h-0 flex-1">
        <section
          className={`${
            activePane === 'problem' ? 'flex' : 'hidden'
          } min-h-0 w-full shrink-0 flex-col border-r border-slate-800 bg-slate-900/70 xl:flex xl:w-[31%] xl:min-w-[320px] xl:max-w-[540px]`}
        >
          <ProblemPanel
            question={question}
            questionError={questionError}
            onRetryQuestion={onRetryQuestion}
          />
        </section>

        <section
          className={`${
            activePane === 'code' ? 'flex' : 'hidden'
          } min-h-0 min-w-0 flex-1 flex-col bg-[#0d1117] xl:flex`}
        >
          <div className="flex shrink-0 items-center gap-3 border-b border-slate-800 bg-slate-900/80 px-3 py-2">
            <div className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-amber-500/80" />
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/80" />
            </div>
            <span className="hidden h-4 w-px bg-slate-800 sm:block" />
            <span className="hidden font-mono text-[11px] text-slate-500 sm:block">
              solution.{selectedLanguage === 'cpp' ? 'cpp' : selectedLanguage === 'python' ? 'py' : selectedLanguage === 'javascript' ? 'js' : selectedLanguage}
            </span>
            <div className="ml-auto flex items-center gap-2">
              <span className="hidden rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-slate-500 md:block">
                Private
              </span>
              <label htmlFor="build-language" className="sr-only">
                Language
              </label>
              <select
                id="build-language"
                value={selectedLanguage}
                onChange={(event) => onLanguageChange(event.target.value)}
                disabled={hasSubmitted}
                className="cursor-pointer rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-bold text-slate-200 outline-none transition focus:border-amber-500/60 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <option value="javascript">JavaScript</option>
                <option value="python">Python</option>
                <option value="cpp">C++</option>
                <option value="java">Java</option>
                <option value="go">Go</option>
                <option value="rust">Rust</option>
              </select>
            </div>
          </div>

          <div className="relative min-h-0 flex-1">
            <MonacoEditor
              roomId={roomCode}
              language={selectedLanguage}
              languageId={JUDGE0_LANGUAGES[selectedLanguage]}
              readOnly={hasSubmitted}
              isIsolated
              defaultStdin={defaultStdin}
              onMount={onEditorMount}
            />
            {hasSubmitted && (
              <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-slate-950/80 backdrop-blur-[2px]">
                <span className="text-lg font-black uppercase tracking-widest text-emerald-400">
                  Build submitted
                </span>
                <span className="text-[10px] uppercase tracking-widest text-slate-400">
                  Waiting for the other players...
                </span>
              </div>
            )}
          </div>
        </section>

        <section
          className={`${
            activePane === 'canvas' ? 'flex' : 'hidden'
          } min-h-0 w-full shrink-0 flex-col border-l border-slate-800 bg-slate-900/70 xl:flex xl:w-[27%] xl:min-w-[300px]`}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/80 px-3 py-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">
              Whiteboard
            </span>
            <span className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[9px] font-black uppercase tracking-wider text-slate-500">
              Private
            </span>
          </div>
          <div className="relative min-h-0 flex-1">
            <CollaborativeCanvas
              roomId={roomCode}
              isIsolated
              onMount={onCanvasMount}
            />
            {hasSubmitted && (
              <div className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-2 bg-slate-950/80 backdrop-blur-[2px]">
                <span className="text-lg font-black uppercase tracking-widest text-emerald-400">
                  Canvas submitted
                </span>
                <span className="text-[10px] uppercase tracking-widest text-slate-400">
                  Waiting for the other players...
                </span>
              </div>
            )}
          </div>
        </section>
      </main>

      <footer className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-800 bg-[#0b101b] px-4 py-1.5 text-[9px] font-bold uppercase tracking-wider text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className={`h-1.5 w-1.5 rounded-full ${hasSubmitted ? 'bg-emerald-500' : 'bg-amber-500'}`} />
          {hasSubmitted ? 'Submission locked' : 'Private workspace active'}
        </span>
        <span className="hidden sm:inline">Code and canvas stay local until you submit</span>
        <span className="ml-auto font-mono text-slate-500">{roomCode} · R{currentRound}</span>
      </footer>
    </div>
  );
}
