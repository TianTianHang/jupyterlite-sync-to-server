/**
 * Example of [Jest](https://jestjs.io/docs/getting-started) unit tests
 * Testing the refactored RemoteFileDrive functionality
 */

import { Contents } from '@jupyterlab/services';
import { RemoteFileDrive } from '../remote-file-drive';

// Mock the fetch API for testing
global.fetch = jest.fn();

describe('RemoteFileDrive', () => {
  let drive: RemoteFileDrive;

  const mockOptions = {
    baseUrl: 'http://localhost:8000'
  };

  beforeEach(() => {
    (global.fetch as jest.MockedFunction<typeof fetch>).mockClear();
    drive = new RemoteFileDrive(mockOptions);

    // Set the external token for test purposes
    drive.setToken('mock-token');
  });

  afterEach(() => {
    drive.dispose();
  });

  describe('delete method', () => {
    it('should call DELETE endpoint with delete=1 parameter', async () => {
      const mockResponse = new Response('', { status: 200 });
      (global.fetch as jest.MockedFunction<typeof fetch>).mockResolvedValue(mockResponse);

      await drive.delete('/path/to/file.txt');

      expect(global.fetch).toHaveBeenCalledWith(
        'http://localhost:8000/api/v1/path/path/to/file.txt?delete=1',
        {
          method: 'DELETE',
          headers: {
            Authorization: 'Bearer mock-token'
          }
        }
      );
    });
  });

  describe('get method', () => {
    it('should call GET endpoint to retrieve file/folder info', async () => {
      const mockResponse = {
        type: 'file',
        data: {
          id: '123',
          name: 'test.txt',
          path: '/test.txt',
          file_size: 100,
          formatted_file_size: '100 bytes',
          mime_type: 'text/plain',
          is_public: false,
          storage_backend: 'local',
          owner: {},
          folder: null,
          folder_name: '',
          created_at: '2023-01-01T00:00:00Z',
          updated_at: '2023-01-01T00:00:00Z',
          download_url: '/media/test.txt'
        }
      };

      (global.fetch as jest.MockedFunction<typeof fetch>)
        .mockResolvedValueOnce(new Response(JSON.stringify(mockResponse), { status: 200 }));

      const result = await drive.get('/test.txt');

      expect(global.fetch).toHaveBeenCalledWith(
        'http://localhost:8000/api/v1/path/test.txt',
        {
          headers: {
            Authorization: 'Bearer mock-token'
          }
        }
      );

      expect(result.path).toBe('/test.txt');
      expect(result.name).toBe('test.txt');
    });
  });

  describe('getDownloadUrl method', () => {
    it('should return download URL with download parameter', async () => {
      const downloadUrl = await drive.getDownloadUrl('/test.txt');

      expect(downloadUrl).toBe('http://localhost:8000/api/v1/path/test.txt?download=1');
    });
  });

  describe('save method', () => {
    it('should call upload endpoint', async () => {
      const mockFileResponse = {
        id: '123',
        name: 'newfile.txt',
        path: '/newfile.txt',
        file_size: 100,
        formatted_file_size: '100 bytes',
        mime_type: 'text/plain',
        is_public: false,
        storage_backend: 'local',
        owner: {},
        folder: null,
        folder_name: '',
        created_at: '2023-01-01T00:00:00Z',
        updated_at: '2023-01-01T00:00:00Z',
        download_url: '/media/newfile.txt'
      };

      (global.fetch as jest.MockedFunction<typeof fetch>)
        .mockResolvedValue(new Response(JSON.stringify(mockFileResponse), { status: 200 }));

      const model: Contents.IModel = {
        type: 'file',
        format: 'text',
        name: 'newfile.txt',
        path: '/newfile.txt',
        content: 'test content',
        writable: true,
        created: new Date().toISOString(),
        last_modified: new Date().toISOString(),
        mimetype: 'text/plain'
      };

      await drive.save('/newfile.txt', model);

      expect(global.fetch).toHaveBeenCalledWith(
        'http://localhost:8000/api/v1/path/upload/',
        expect.objectContaining({
          method: 'POST',
          headers: {
            Authorization: 'Bearer mock-token'
          }
        })
      );
    });
  });

  describe('rename method', () => {
    it('should call move_copy endpoint with move operation', async () => {
      const mockResponse = {
        message: 'File successfully moved',
        file: {
          id: '123',
          name: 'renamed.txt',
          path: '/renamed.txt',
          file_size: 100,
          formatted_file_size: '100 bytes',
          mime_type: 'text/plain',
          is_public: false,
          storage_backend: 'local',
          owner: {},
          folder: null,
          folder_name: '',
          created_at: '2023-01-01T00:00:00Z',
          updated_at: '2023-01-01T00:00:00Z',
          download_url: '/media/renamed.txt'
        }
      };

      (global.fetch as jest.MockedFunction<typeof fetch>).mockResolvedValue(
        new Response(JSON.stringify(mockResponse), { status: 200 })
      );

      await drive.rename('/old.txt', '/renamed.txt');

      expect(global.fetch).toHaveBeenCalledWith(
        'http://localhost:8000/api/v1/path/move_copy/',
        expect.objectContaining({
          method: 'POST',
          headers: {
            Authorization: 'Bearer mock-token',
            'Content-Type': 'application/json'
          }
        })
      );
    });
  });

  describe('copy method', () => {
    it('should call move_copy endpoint with copy operation', async () => {
      const mockResponse = {
        message: 'File successfully copied',
        file: {
          id: '123',
          name: 'copy.txt',
          path: '/copy.txt',
          file_size: 100,
          formatted_file_size: '100 bytes',
          mime_type: 'text/plain',
          is_public: false,
          storage_backend: 'local',
          owner: {},
          folder: null,
          folder_name: '',
          created_at: '2023-01-01T00:00:00Z',
          updated_at: '2023-01-01T00:00:00Z',
          download_url: '/media/copy.txt'
        }
      };

      (global.fetch as jest.MockedFunction<typeof fetch>).mockResolvedValue(
        new Response(JSON.stringify(mockResponse), { status: 200 })
      );

      await drive.copy('/source.txt', '/destination/');

      expect(global.fetch).toHaveBeenCalledWith(
        'http://localhost:8000/api/v1/path/move_copy/',
        expect.objectContaining({
          method: 'POST',
          headers: {
            Authorization: 'Bearer mock-token',
            'Content-Type': 'application/json'
          }
        })
      );
    });
  });
});
