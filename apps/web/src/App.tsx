import { useApp, type View } from './store/app';
import { Office } from './views/Office';
import { CommandCenter } from './views/CommandCenter';
import { TasksView } from './views/Tasks';
import { ChatView } from './views/Chat';
import { MeetingsView } from './views/Meetings';
import { MemoryView } from './views/Memory';
import { Comms } from './views/Comms';
import { LlmsView, canSeeLlms } from './views/Llms';
import { Login } from './views/Login';

const tabs: { id: View; label: string }[] = [
  { id: 'office', label: 'Virtual Office' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'chat', label: 'Chat' },
  { id: 'meetings', label: 'Meetings' },
  { id: 'memory', label: 'Memory' },
  { id: 'command', label: 'Command Center' },
  { id: 'comms', label: 'Communication' },
  { id: 'llms', label: 'LLMs' },
];

export function App() {
  const { view, setView, user } = useApp();
  if (!user) return <Login />;
  return (
    <div className="flex h-full flex-col">
      <nav className="flex gap-2 border-b border-slate-800 p-2">
        {tabs.filter((t) => t.id !== 'llms' || canSeeLlms(user.role)).map((t) => (
          <button
            key={t.id}
            onClick={() => setView(t.id)}
            className={`rounded px-3 py-1 text-sm ${view === t.id ? 'bg-indigo-600' : 'bg-slate-800 hover:bg-slate-700'}`}
          >
            {t.label}
          </button>
        ))}
        <span className="ml-auto text-sm text-slate-400">{user.email} · {user.role}</span>
      </nav>
      <main className="min-h-0 flex-1">
        {view === 'office' && <Office />}
        {view === 'tasks' && <TasksView canWrite={['ceo', 'admin', 'manager'].includes(user.role)} role={user.role} />}
        {view === 'chat' && <ChatView canWrite={['ceo', 'admin', 'manager'].includes(user.role)} />}
        {view === 'meetings' && <MeetingsView canWrite={['ceo', 'admin', 'manager'].includes(user.role)} isCeo={user.role === 'ceo'} />}
        {view === 'memory' && <MemoryView isCeo={user.role === 'ceo'} />}
        {view === 'command' && <CommandCenter />}
        {view === 'comms' && <Comms />}
        {view === 'llms' && canSeeLlms(user.role) && <LlmsView />}
      </main>
    </div>
  );
}
