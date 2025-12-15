import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';

import {
  IToolbarWidgetRegistry,
  ToolbarButton,
  createToolbarFactory,
  setToolbar
} from '@jupyterlab/apputils';

import { IFileBrowserFactory, Uploader } from '@jupyterlab/filebrowser';

import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { ITranslator, nullTranslator } from '@jupyterlab/translation';

import {
  listIcon,
  refreshIcon,
  FilenameSearcher,
  IScore
} from '@jupyterlab/ui-components';

import { IRemoteFileDriveOptions, RemoteFileDrive } from './remote-file-drive';

/**
 * The class name added to the filter box.
 */
const FILTERBOX_CLASS = 'jp-RemoteFileBrowser-filterBox';

const PLUGIN_ID = 'jupyterlite-sync-to-server';
const DRIVE_NAME = 'remote-file-drive'; // 必须与 RemoteFileDrive.name 一致

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'A JupyterLite extension with UI for remote file drive.',
  autoStart: true,
  requires: [IFileBrowserFactory, ITranslator],
  optional: [IToolbarWidgetRegistry],
  activate: async (
    app: JupyterFrontEnd,
    settingRegistry: ISettingRegistry,
    browserFactory: IFileBrowserFactory,
    translator: ITranslator,
    toolbarRegistry: IToolbarWidgetRegistry | null
  ) => {
    console.log(
      'JupyterLab extension jupyterlite-sync-to-server is activated!'
    );

    const trans =
      translator.load('jupyterlite-sync-to-server') || nullTranslator;
    let baseUrl = '';
    let remoteDrive: RemoteFileDrive | null = null;

    // 创建并注册 Drive 的函数
    function setupDrive(settings: ISettingRegistry.ISettings | null): void {
      if (!settings) {
        baseUrl = 'http://localhost:8000';
      } else {
        baseUrl =
          (settings.get('baseUrl').composite as string) ||
          window.location.origin;
      }

      const options: IRemoteFileDriveOptions = {
        baseUrl
      };

      remoteDrive = new RemoteFileDrive(options);
      app.serviceManager.contents.addDrive(remoteDrive);

      // 创建 FileBrowser（只创建一次或更新引用）
      if (
        ![...app.shell.widgets('left')].some(
          w => w.id === 'jp-remote-file-browser'
        )
      ) {
        createAndAddFileBrowser();
      }
    }

    // 创建并添加 FileBrowser 到侧边栏
    function createAndAddFileBrowser(): void {
      if (!remoteDrive) {
        return;
      }

      const browser = browserFactory.createFileBrowser(
        'jp-remote-file-browser',
        {
          driveName: remoteDrive.name,
          restore: false // 因为配置可能变化，不恢复状态
        }
      );

      browser.title.icon = listIcon;
      browser.title.caption = trans.__('Remote Files');
      browser.showFileCheckboxes = false;

      // 设置工具栏
      if (toolbarRegistry && settingRegistry) {
        const toolbar = browser.toolbar;
        toolbar.id = 'jp-remote-file-toolbar';

        setToolbar(
          toolbar,
          createToolbarFactory(
            toolbarRegistry,
            settingRegistry,
            DRIVE_NAME,
            PLUGIN_ID,
            translator
          ),
          toolbar
        );

        // 自定义按钮：刷新
        toolbarRegistry.addFactory(DRIVE_NAME, 'refresh', () => {
          return new ToolbarButton({
            icon: refreshIcon,
            onClick: () => browser.model.refresh(),
            tooltip: trans.__('Refresh')
          });
        });

        // 上传器
        toolbarRegistry.addFactory(DRIVE_NAME, 'uploader', () => {
          return new Uploader({ model: browser.model, translator });
        });

        // 搜索框
        toolbarRegistry.addFactory(DRIVE_NAME, 'filename-searcher', () => {
          const searcher = FilenameSearcher({
            updateFilter: (
              filterFn: (item: string) => Partial<IScore> | null,
              query?: string
            ) => {
              browser.model.setFilter(value => {
                return filterFn(value.name.toLowerCase());
              });
            },
            useFuzzyFilter: true,
            placeholder: trans.__('Filter files by name'),
            forceRefresh: false
          });
          searcher.addClass(FILTERBOX_CLASS);
          return searcher;
        });
      }

      // 添加到左侧边栏
      app.shell.add(browser, 'left', { rank: 200 }); // rank 控制顺序
    }

    // 加载初始设置
    try {
      const initialSettings = await settingRegistry.load(PLUGIN_ID);
      setupDrive(initialSettings);
    } catch (reason) {
      console.error('Failed to load settings for remote file drive.', reason);
      setupDrive(null);
    }

    // 监听设置变化（支持热重载）
    settingRegistry.pluginChanged.connect((sender, pluginId) => {
      if (pluginId === PLUGIN_ID) {
        settingRegistry.load(PLUGIN_ID).then(setupDrive).catch(console.error);
      }
    });

    // 发送准备就绪消息到父窗口，用于iframe集成
    window.parent.postMessage({ type: 'JUPYTER_READY' }, '*');

    // 监听来自父窗口的消息，用于接收配置
    window.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'SET_JUPYTER_CONFIG') {
        const config = event.data.config;
        if (config && remoteDrive) {
          if (config.token) {
            remoteDrive.setToken(config.token);
          }
          if (config.baseUrl) {
            remoteDrive.setBaseUrl(config.baseUrl);
          }
        }
      }
    });
  }
};

export default plugin;
