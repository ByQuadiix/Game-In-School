import '@ki-firma/shared/ui/base.css';
import './game.css';
import { mount } from 'svelte';
import App from './App.svelte';

mount(App, { target: document.getElementById('app')! });
