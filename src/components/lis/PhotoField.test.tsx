import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { PhotoField } from './PhotoField';
import { uploadQcPhoto } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  uploadQcPhoto: vi.fn(),
  deleteQcPhoto: vi.fn(),
}));

const field = { label: 'Media', type: 'photo' as const, maxPhotos: 5 };

describe('PhotoField', () => {
  it('shows successful images on both sides of a failed upload', async () => {
    vi.mocked(uploadQcPhoto)
      .mockResolvedValueOnce({ url: '/uploads/qc-photos/first.png' })
      .mockRejectedValueOnce(new Error('Unsupported file'))
      .mockResolvedValueOnce({ url: '/LIS/uploads/qc-photos/last.png' });
    function Form() {
      const [value, setValue] = useState<string[]>([]);
      return <PhotoField field={field} value={value} onChange={setValue} />;
    }
    const { container } = render(<Form />);
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: ['first.png', 'bad.png', 'last.png'].map((name) => new File(['image'], name, { type: 'image/png' })) },
    });
    await waitFor(() => expect(screen.getAllByAltText('QC photo')).toHaveLength(2));
    expect(screen.getAllByAltText('QC photo').map((img) => img.getAttribute('src'))).toEqual([
      '/uploads/qc-photos/first.png?lis_media=1',
      '/LIS/uploads/qc-photos/last.png?lis_media=1',
    ]);
  });

  it('renders saved images and videos', () => {
    const { container } = render(
      <PhotoField
        field={field}
        value={['/LIS/uploads/qc-photos/a.webp', '/LIS/api/uploads/qc-photos/b.mp4']}
        onChange={() => {}}
      />,
    );

    expect(screen.getByAltText('QC photo')).toHaveAttribute('src', '/LIS/uploads/qc-photos/a.webp?lis_media=1');
    expect(screen.getByLabelText('QC video')).toHaveAttribute('src', '/LIS/uploads/qc-photos/b.mp4?lis_media=1');
    expect(container.querySelector('input[type="file"]')).toHaveAttribute(
      'accept',
      'image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime',
    );
  });
});
