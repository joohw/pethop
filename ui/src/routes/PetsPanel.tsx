import { useState } from 'react';
import PetDetailPage from './PetDetailPage';
import PetsPage from './PetsPage';

export default function PetsPanel() {
  const [previewKey, setPreviewKey] = useState('');
  const [detailKey, setDetailKey] = useState('');

  return detailKey ? (
    <PetDetailPage
      petKey={detailKey}
      onBack={() => setDetailKey('')}
      onRemoved={() => setDetailKey('')}
    />
  ) : (
    <PetsPage previewKey={previewKey} onBrowse={setPreviewKey} onOpenPet={setDetailKey} />
  );
}
