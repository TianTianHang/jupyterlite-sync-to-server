import {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';

import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { IRemoteFileDriveOptions, RemoteFileDrive } from './remote-file-drive';
/**
 * Initialization data for the jupyterlite-sync-to-server extension.
 */
const PLUGIN_ID = 'jupyterlite-sync-to-server:plugin';
const plugin: JupyterFrontEndPlugin<void> = {
  id: PLUGIN_ID,
  description: 'A JupyterLite extension.',
  autoStart: true,
  activate: (app: JupyterFrontEnd, settingRegistry: ISettingRegistry) => {
    console.log(
      'JupyterLab extension jupyterlite-sync-to-server is activated!'
    );
    let baseUrl = '';

    // 加载用户配置

    function loadSettings(settings: ISettingRegistry.ISettings | null): void {
      if (!settings) {
        return;
      }
      baseUrl = (settings.get('baseUrl').composite as string) || '';
      // 如果为空，回退到当前 origin（适用于 JupyterLite 部署在同一域）
      if (!baseUrl) {
        baseUrl = window.location.origin;
      }
      // 创建并注册 Drive
      const options: IRemoteFileDriveOptions = {
        baseUrl,
        getJwtToken: () => {}
      };
      const cm = app.serviceManager.contents;
      cm.addDrive(new RemoteFileDrive(options));
    }
    // 获取初始设置

    const initialSettings = settingRegistry.load(PLUGIN_ID);

    initialSettings.then(loadSettings).catch(reason => {
      console.error('Failed to load settings for remote file drive.', reason);
      // 即使加载失败，也尝试用默认值启动
      loadSettings(null);
    });

    // 监听配置变化（可选，支持热重载）
    settingRegistry.pluginChanged.connect((sender, pluginId) => {
      if (pluginId === PLUGIN_ID) {
        settingRegistry.load(PLUGIN_ID).then(loadSettings);
      }
    });
  }
};

export default plugin;
