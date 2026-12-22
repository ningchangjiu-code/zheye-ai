import { defineConfig } from '@playwright/test'
export default defineConfig({testDir:'e2e',workers:2,timeout:65000,use:{baseURL:'http://127.0.0.1:5189',locale:'zh-CN',launchOptions:{executablePath:process.env.CHROMIUM_PATH||undefined}},expect:{timeout:22000}})
