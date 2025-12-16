import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';

import {
  IToolbarWidgetRegistry,
  ToolbarButton} from '@jupyterlab/apputils';

import { IFileBrowserFactory, Uploader } from '@jupyterlab/filebrowser';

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

const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'A JupyterLite extension with UI for remote file drive.',
  autoStart: true,
  requires: [IFileBrowserFactory, ITranslator],
  optional: [IToolbarWidgetRegistry],
  activate: async (
    app: JupyterFrontEnd,
    browserFactory: IFileBrowserFactory,
    translator: ITranslator,
    toolbarRegistry: IToolbarWidgetRegistry | null
  ) => {
    console.log(
      'JupyterLab extension jupyterlite-sync-to-server is activated!'
    );

    const trans =
      translator.load('jupyterlite-sync-to-server') || nullTranslator;
    let baseUrl = window.location.origin; // 默认使用当前 origin
    let remoteDrive: RemoteFileDrive | null = null;

    // 创建并注册 Drive
    function setupDrive(): void {
      const options: IRemoteFileDriveOptions = {
        baseUrl
      };

      remoteDrive = new RemoteFileDrive(options);
      app.serviceManager.contents.addDrive(remoteDrive);

      // 创建 FileBrowser（只创建一次）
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
          restore: false
        }
      );

      browser.title.icon = listIcon;
      browser.title.caption = trans.__('Remote Files');
      browser.showFileCheckboxes = false;

      // 设置工具栏（仅当 toolbarRegistry 存在时）
      if (toolbarRegistry) {
        const toolbar = browser.toolbar;
        toolbar.id = 'jp-remote-file-toolbar';

        // 自定义按钮：刷新
        toolbar.addItem('refresh', new ToolbarButton({
          icon: refreshIcon,
          onClick: () => browser.model.refresh(),
          tooltip: trans.__('Refresh')
        }));

        // 上传器
        toolbar.addItem('uploader', new Uploader({ model: browser.model, translator }));
        
        // 搜索框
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
        toolbar.addItem('filename-searcher', searcher);
      }

      // 添加到左侧边栏
      app.shell.add(browser, 'left', { rank: 200 });
    }

    // 初始化 Drive
    setupDrive();

    // 发送准备就绪消息到父窗口，用于 iframe 集成
    window.parent.postMessage({ type: 'JUPYTER_READY' }, '*');

    // 监听来自父窗口的消息，用于接收配置
    window.addEventListener('message', event => {
      if (event.data && event.data.type === 'SET_JUPYTER_CONFIG') {
        const config = event.data.config;
        if (config && remoteDrive) {
          if (config.token) {
            remoteDrive.setToken(config.token);
          }
          if (config.baseUrl) {
            remoteDrive.setBaseUrl(config.baseUrl);
            // 如果 baseUrl 改变，可能需要重新初始化？这里假设 RemoteFileDrive 支持动态更新
          }
        }
      }
    });
  }
};

export default plugin;