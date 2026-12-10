import React from 'react';
import { StudioProvider, useStudio } from './context/StudioContext.tsx';
import { StudioLayout } from './components/layout/StudioLayout.tsx';
import { HomePage } from './components/pages/HomePage.tsx';
import { AssistantPage } from './components/pages/AssistantPage.tsx';
import { ReferencesPage } from './components/pages/ReferencesPage.tsx';
import { ProjectsPage } from './components/pages/ProjectsPage.tsx';
import { ScriptLabPage } from './components/pages/ScriptLabPage.tsx';
import { StoryboardPage } from './components/pages/StoryboardPage.tsx';
import { ThumbnailLabPage } from './components/pages/ThumbnailLabPage.tsx';
import { AnalyticsPage } from './components/pages/AnalyticsPage.tsx';
import { SettingsPage } from './components/pages/SettingsPage.tsx';
import { OfflineIndicator } from './components/ui/PWAInstallButton.tsx';
import { VideoSplashScreen } from './components/ui/VideoSplashScreen.tsx';
import { AppErrorBoundary } from './components/ui/AppErrorBoundary.tsx';

const StudioRouter: React.FC = () => {
  const { activeSection, isLoaded } = useStudio();

  if (!isLoaded) {
    return (
      <div className="w-full flex-1 flex items-center justify-center min-h-[60vh]">
        <p className="text-xs font-mono text-zinc-400">Loading Personal AI Studio...</p>
      </div>
    );
  }

  let activePage: React.ReactNode;
  switch (activeSection) {
    case 'home':
      activePage = <HomePage />;
      break;
    case 'assistant':
      activePage = <AssistantPage />;
      break;
    case 'references':
      activePage = <ReferencesPage />;
      break;
    case 'projects':
      activePage = <ProjectsPage />;
      break;
    case 'scripts':
      activePage = <ScriptLabPage />;
      break;
    case 'storyboards':
      activePage = <StoryboardPage />;
      break;
    case 'thumbnails':
      activePage = <ThumbnailLabPage />;
      break;
    case 'analytics':
      activePage = <AnalyticsPage />;
      break;
    case 'settings':
      activePage = <SettingsPage />;
      break;
    default:
      activePage = <HomePage />;
      break;
  }

  return (
    <div key={activeSection} className="w-full flex-1 flex flex-col min-h-0">
      {activePage}
    </div>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <StudioProvider>
        <StudioLayout>
          <StudioRouter />
        </StudioLayout>
        <OfflineIndicator />
        <VideoSplashScreen />
      </StudioProvider>
    </AppErrorBoundary>
  );
}
