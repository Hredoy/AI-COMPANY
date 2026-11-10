import { useApp } from './store/app';
import { Office } from './views/Office';
import { CommandCenter } from './views/CommandCenter';
import { TasksView } from './views/Tasks';
import { PlaybooksView } from './views/Playbooks';
import { UsageView } from './views/Usage';
import { ChatView } from './views/Chat';
import { MeetingsView } from './views/Meetings';
import { MemoryView } from './views/Memory';
import { Comms } from './views/Comms';
import { LlmsView, canSeeLlms } from './views/Llms';
import { Login } from './views/Login';
import { AppShell } from './shell/AppShell';
import { Toaster } from './ui/toast';

export function App() {
  const { view, user } = useApp();
  // One toast container for the whole app, outside anything that comes and goes, so it survives signing in and out.
  return (
    <>
      {user ? <Signed user={user} view={view} /> : <Login />}
      <Toaster />
    </>
  );
}

function Signed({ user, view }: { user: NonNullable<ReturnType<typeof useApp.getState>['user']>; view: ReturnType<typeof useApp.getState>['view'] }) {
  const canWrite = ['ceo', 'admin', 'manager'].includes(user.role);
  return (
    <AppShell user={user}>
      {view === 'office' && <Office />}
      {view === 'tasks' && <TasksView canWrite={canWrite} role={user.role} />}
      {view === 'playbooks' && <PlaybooksView canWrite={canWrite} />}
      {view === 'chat' && <ChatView canWrite={canWrite} />}
      {view === 'meetings' && <MeetingsView canWrite={canWrite} isCeo={user.role === 'ceo'} />}
      {view === 'memory' && <MemoryView isCeo={user.role === 'ceo'} />}
      {view === 'command' && <CommandCenter />}
      {view === 'comms' && <Comms />}
      {view === 'usage' && ['ceo', 'admin', 'manager'].includes(user.role) && <UsageView />}
      {view === 'llms' && canSeeLlms(user.role) && <LlmsView />}
    </AppShell>
  );
}
