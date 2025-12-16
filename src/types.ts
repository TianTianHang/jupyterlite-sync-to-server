// types.ts
// Interfaces matching the new API specification
export interface IFileEntry {
  id: string;
  name: string; // filename only (not full path)
  path: string; // full path
  file_size: number;
  formatted_file_size: string;
  mime_type: string;
  is_public: boolean;
  storage_backend: string;
  owner: any;
  folder: string | null; // folder UUID
  folder_name: string;
  created_at: string;
  updated_at: string;
  download_url: string;
}

export interface IFolderEntry {
  id: string;
  name: string; // folder name only
  path: string; // full path
  owner: any;
  parent: string | null; // parent folder UUID
  is_public: boolean;
  created_at: string;
  updated_at: string;
  children_count: {
    files: number;
    folders: number;
    total: number;
  };
}

export interface IPathApiResponse {
  path: string;
  files: IFileEntry[];
  folders: IFolderEntry[];
}

export interface IPathGetResponse {
  type: 'file' | 'folder';
  data: IFileEntry | IFolderEntry;
}
