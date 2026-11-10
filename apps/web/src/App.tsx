import { useApp } from './store/app';
import { Office } from './views/Office';
import { CommandCenter } from './views/CommandCenter';
import { TasksView } from './views/Tasks';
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
  if (!user) {
    return (
      <>
        <Login />
        <Toaster />
      </>
    );
  }
  const canWrite = ['ceo', 'admin', 'manager'].includes(user.role);
  return (
    <AppShell user={user}>
      {view === 'office' && <Office />}
      {view === 'tasks' && <TasksView canWrite={canWrite} role={user.role} />}
      {view === 'chat' && <ChatView canWrite={canWrite} />}
      {view === 'meetings' && <MeetingsView canWrite={canWrite} isCeo={user.role === 'ceo'} />}
      {view === 'memory' && <MemoryView isCeo={user.role === 'ceo'} />}
      {view === 'command' && <CommandCenter />}
      {view === 'comms' && <Comms />}
      {view === 'llms' && canSeeLlms(user.role) && <LlmsView />}
    </AppShell>
  );
}
