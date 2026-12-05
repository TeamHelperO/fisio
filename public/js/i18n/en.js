// Dicionário do inglês: junta as partes (o texto em português é a chave)
import core from './en-core.js';
import clinical from './en-clinical.js';
import records from './en-records.js';
import settings from './en-settings.js';
import pub from './en-public.js';
import server from './en-server.js';

export default { ...server, ...clinical, ...pub, ...settings, ...records, ...core };
