<template>
  <BaseDialog :show="show" :title="t('admin.accounts.fingerprint.title')" width="normal" @close="handleClose">
    <div class="space-y-4">
      <div
        v-if="account"
        class="flex items-center justify-between rounded-xl border border-gray-200 bg-gradient-to-r from-gray-50 to-gray-100 p-3 dark:border-dark-500 dark:from-dark-700 dark:to-dark-600"
      >
        <div class="flex items-center gap-3">
          <div class="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-primary-500 to-primary-600">
            <Icon name="sparkles" size="md" class="text-white" :stroke-width="2" />
          </div>
          <div>
            <div class="font-semibold text-gray-900 dark:text-gray-100">{{ account.name }}</div>
            <div class="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">
              <span class="rounded bg-gray-200 px-1.5 py-0.5 text-[10px] font-medium uppercase dark:bg-dark-500">
                {{ account.platform }}
              </span>
              <span>{{ t('admin.accounts.account') }}</span>
            </div>
          </div>
        </div>
      </div>

      <div v-if="stage === 'idle'" class="space-y-3">
        <p class="text-sm text-gray-600 dark:text-gray-400">
          {{ t('admin.accounts.fingerprint.intro') }}
        </p>
        <div v-if="availableModels.length > 0" class="space-y-1.5">
          <label class="text-sm font-medium text-gray-700 dark:text-gray-300">
            {{ t('admin.accounts.selectTestModel') }}
          </label>
          <Select
            v-model="selectedModelId"
            :options="availableModels"
            value-key="id"
            label-key="display_name"
            :disabled="loadingModels"
          />
        </div>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          {{ t('admin.accounts.fingerprint.disclaimer') }}
        </p>
      </div>

      <div v-else-if="stage === 'probing' || stage === 'analyzing'" class="space-y-3 py-6 text-center">
        <div class="mx-auto h-10 w-10 animate-spin rounded-full border-4 border-primary-200 border-t-primary-600"></div>
        <p class="text-sm font-medium text-gray-700 dark:text-gray-300">
          {{
            stage === 'probing'
              ? t('admin.accounts.fingerprint.probing', { current: progressCurrent, total: progressTotal })
              : t('admin.accounts.fingerprint.analyzing')
          }}
        </p>
        <p class="text-xs text-gray-500 dark:text-gray-400">{{ t('admin.accounts.fingerprint.probingHint') }}</p>
      </div>

      <div v-else-if="stage === 'error'" class="space-y-3">
        <div class="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
          {{ errorMessage }}
        </div>
      </div>

      <div v-else-if="stage === 'done' && analysis" class="space-y-4">
        <div
          v-if="mismatchDetected"
          class="rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/40 dark:bg-red-500/10 dark:text-red-400"
        >
          <div class="flex items-center gap-2 font-semibold">
            <Icon name="exclamationTriangle" size="sm" />
            {{ t('admin.accounts.fingerprint.mismatchTitle') }}
          </div>
          <p class="mt-1">
            {{
              t('admin.accounts.fingerprint.mismatchBody', {
                platform: account?.platform,
                detected: analysis.family_prediction_name
              })
            }}
          </p>
        </div>

        <div
          v-else-if="analysis.decision === 'accept'"
          class="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700 dark:border-green-500/30 dark:bg-green-500/10 dark:text-green-400"
        >
          <div class="flex items-center gap-2 font-semibold">
            <Icon name="checkCircle" size="sm" />
            {{ t('admin.accounts.fingerprint.acceptedTitle', { model: analysis.accepted_model_name }) }}
          </div>
          <p class="mt-1">
            {{ t('admin.accounts.fingerprint.acceptedBody', { probability: formatPct(analysis.probability) }) }}
          </p>
        </div>

        <div
          v-else
          class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-400"
        >
          <div class="flex items-center gap-2 font-semibold">
            <Icon name="questionCircle" size="sm" />
            {{ t('admin.accounts.fingerprint.rejectedTitle') }}
          </div>
          <p class="mt-1">{{ analysis.reject_reason_zh || t('admin.accounts.fingerprint.rejectedBody') }}</p>
        </div>

        <div class="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div
            v-for="item in analysis.family_probabilities"
            :key="item.family"
            class="rounded-lg border border-gray-200 p-2.5 text-center dark:border-dark-500"
          >
            <div class="text-xs text-gray-500 dark:text-gray-400">{{ item.display_name }}</div>
            <div class="text-lg font-semibold text-gray-900 dark:text-gray-100">{{ formatPct(item.probability) }}</div>
          </div>
          <div class="rounded-lg border border-gray-200 p-2.5 text-center dark:border-dark-500">
            <div class="text-xs text-gray-500 dark:text-gray-400">{{ t('admin.accounts.fingerprint.unknownSource') }}</div>
            <div class="text-lg font-semibold text-gray-900 dark:text-gray-100">
              {{ formatPct(analysis.unknown_probability) }}
            </div>
          </div>
        </div>

        <div class="overflow-hidden rounded-lg border border-gray-200 dark:border-dark-500">
          <table class="w-full text-left text-sm">
            <thead class="bg-gray-50 text-xs uppercase text-gray-500 dark:bg-dark-700 dark:text-gray-400">
              <tr>
                <th class="px-3 py-2">{{ t('admin.accounts.fingerprint.candidate') }}</th>
                <th class="px-3 py-2">{{ t('admin.accounts.fingerprint.probability') }}</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-dark-600">
              <tr v-for="item in topResults" :key="item.model">
                <td class="px-3 py-2 text-gray-800 dark:text-gray-200">{{ item.display_name }}</td>
                <td class="px-3 py-2 text-gray-600 dark:text-gray-400">{{ formatPct(item.probability) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <p class="text-xs text-gray-500 dark:text-gray-400">
          {{ t('admin.accounts.fingerprint.disclaimer') }}
          <a
            href="https://github.com/xqy2006/ModelTrace"
            target="_blank"
            rel="noopener noreferrer"
            class="text-primary-600 hover:underline dark:text-primary-400"
          >ModelTrace</a>
        </p>
      </div>
    </div>

    <template #footer>
      <button type="button" class="btn btn-secondary" @click="handleClose">{{ t('common.close') }}</button>
      <button
        v-if="stage === 'idle' || stage === 'error' || stage === 'done'"
        type="button"
        class="btn btn-primary"
        @click="start"
      >
        {{ stage === 'done' || stage === 'error' ? t('admin.accounts.fingerprint.retest') : t('admin.accounts.fingerprint.start') }}
      </button>
    </template>
  </BaseDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import BaseDialog from '@/components/common/BaseDialog.vue'
import Select from '@/components/common/Select.vue'
import { Icon } from '@/components/icons'
import { adminAPI } from '@/api/admin'
import type { Account } from '@/types'
import {
  runModelFingerprintProbe,
  expectedFamilyForPlatform,
  type FingerprintAnalysis,
  type FingerprintModelResult
} from '@/composables/useModelFingerprint'

const { t } = useI18n()

const props = defineProps<{ show: boolean; account: Account | null }>()
const emit = defineEmits<{ (e: 'close'): void }>()

type Stage = 'idle' | 'probing' | 'analyzing' | 'done' | 'error'

const stage = ref<Stage>('idle')
const progressCurrent = ref(0)
const progressTotal = ref(3)
const analysis = ref<FingerprintAnalysis | null>(null)
const errorMessage = ref('')
const selectedModelId = ref('')
const availableModels = ref<Array<{ id: string; display_name: string }>>([])
const loadingModels = ref(false)
let abortController: AbortController | null = null

const topResults = computed<FingerprintModelResult[]>(() => analysis.value?.results.slice(0, 5) ?? [])

const mismatchDetected = computed(() => {
  if (!analysis.value || analysis.value.decision !== 'accept') return false
  const expected = expectedFamilyForPlatform(props.account?.platform)
  if (!expected) return false
  return analysis.value.family_prediction !== expected
})

const formatPct = (value: number) => `${(value * 100).toFixed(1)}%`

const resetState = () => {
  stage.value = 'idle'
  progressCurrent.value = 0
  progressTotal.value = 3
  analysis.value = null
  errorMessage.value = ''
}

const loadAvailableModels = async () => {
  if (!props.account) return
  loadingModels.value = true
  try {
    availableModels.value = await adminAPI.accounts.getAvailableModels(props.account.id)
    selectedModelId.value = availableModels.value[0]?.id ?? ''
  } catch (error) {
    console.error('Failed to load available models:', error)
    availableModels.value = []
    selectedModelId.value = ''
  } finally {
    loadingModels.value = false
  }
}

const start = async () => {
  if (!props.account) return
  analysis.value = null
  errorMessage.value = ''
  stage.value = 'probing'
  progressCurrent.value = 0
  abortController?.abort()
  abortController = new AbortController()

  try {
    const { analysis: result } = await runModelFingerprintProbe(
      props.account.id,
      selectedModelId.value,
      abortController.signal,
      (progress) => {
        stage.value = progress.stage
        progressCurrent.value = progress.current
        progressTotal.value = progress.total
      }
    )
    analysis.value = result
    stage.value = 'done'
  } catch (error: unknown) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      stage.value = 'idle'
      return
    }
    stage.value = 'error'
    errorMessage.value = error instanceof Error ? error.message : t('common.unknownError')
  }
}

const handleClose = () => {
  abortController?.abort()
  abortController = null
  emit('close')
}

watch(
  () => props.show,
  (value) => {
    if (value) {
      resetState()
      void loadAvailableModels()
    } else {
      abortController?.abort()
      abortController = null
    }
  }
)
</script>
