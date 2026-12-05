import { bootstrapRuntime } from './services/runtime'

App({
  onLaunch() {
    const rt = bootstrapRuntime()
    void rt.capabilities.load()
    void rt.session.reload()
  },
})
