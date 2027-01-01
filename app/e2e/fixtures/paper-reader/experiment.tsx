import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { apiClient, type RunWorkspaceResponse } from '../../../src/shared/api/client';
import { RunKnowledgePanel } from '../../../src/knowledge/RunKnowledgePanel';
import { KnowledgeDatasetPanel } from '../../../src/knowledge/KnowledgeDatasetPanel';

function Experiment() {
  const run = new URLSearchParams(location.search).get('run')!;
  const [workspace, setWorkspace] = useState<RunWorkspaceResponse>();
  useEffect(() => {
    void apiClient.getRunWorkspace(run).then(setWorkspace);
  }, [run]);
  return (
    <>
      {workspace && <RunKnowledgePanel run={run} measurements={workspace.measurements} />}
      <KnowledgeDatasetPanel />
    </>
  );
}
createRoot(document.getElementById('root')!).render(<Experiment />);
